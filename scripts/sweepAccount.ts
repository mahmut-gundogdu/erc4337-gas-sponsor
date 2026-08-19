import { ethers, network } from "hardhat";
import { resolveRoles } from "./lib/roles";
import { loadDeployment, etherscanTxUrl } from "./lib/deployments";
import { buildUserOp, signUserOp, requiredPrefund } from "./lib/userOp";

/**
 * Bir müşteri hesabındaki TÜM TestToken bakiyesini, sponsorlu bir
 * UserOperation ile BAŞKA bir adrese süpürür.
 *
 * Hesap henüz deploy edilmemişse (ilk süpürme), initCode otomatik eklenir —
 * deploy ve transfer AYNI işlemde olur. Hesap zaten deploy edilmişse
 * initCode boş gönderilir — daha ucuzdur.
 *
 * Whitelist kontrolü: hesap Paymaster'da henüz sponsorlu değilse, bu
 * script önce onu ekler (ayrı bir işlem, gerçek gas), sonra süpürmeyi dener.
 *
 * Kullanım:
 *   OWNER_PRIVATE_KEY=0x... RECIPIENT_ADDRESS=0x... \
 *     npx hardhat run scripts/sweepAccount.ts --network sepolia
 *
 * İsteğe bağlı: SALT (varsayılan 0), AMOUNT_TOKENS (verilmezse TÜM bakiye).
 */
async function main() {
  const ownerKey = process.env.OWNER_PRIVATE_KEY;
  const recipient = process.env.RECIPIENT_ADDRESS;
  if (!ownerKey || !/^0x[0-9a-fA-F]{64}$/.test(ownerKey)) {
    throw new Error("OWNER_PRIVATE_KEY geçerli bir private key olmalı (0x + 64 hex karakter).");
  }
  if (!recipient || !ethers.isAddress(recipient)) {
    throw new Error("RECIPIENT_ADDRESS geçerli bir adres olmalı — token'ların süpürüleceği hedef.");
  }
  const salt = BigInt(process.env.SALT ?? "0");

  const deployment = loadDeployment();
  if (!deployment?.accountFactory) {
    throw new Error(`'${network.name}' ağı için factory kaydı bulunamadı.`);
  }

  const roles = await resolveRoles();
  const owner = new ethers.Wallet(ownerKey, ethers.provider);

  const entryPoint = await ethers.getContractAt("IEntryPoint", deployment.entryPoint, roles.relayer);
  const factory = await ethers.getContractAt("SimpleAccountFactory", deployment.accountFactory);
  const paymaster = await ethers.getContractAt("PaymasterContract", deployment.paymaster, roles.sponsorX);
  const token = await ethers.getContractAt("TestToken", deployment.testToken);
  const decimals = await token.decimals();
  const symbol = await token.symbol();

  const accountAddress = await factory.computeAccountAddress(owner.address, salt);
  const codeBefore = await ethers.provider.getCode(accountAddress);
  const isDeployed = codeBefore !== "0x";

  console.log(`\nAğ: ${network.name}`);
  console.log(`Süpürülecek hesap: ${accountAddress}`);
  console.log(`Owner:             ${owner.address}`);
  console.log(`Hedef (recipient): ${recipient}`);
  console.log(`Deploy durumu:     ${isDeployed ? "zaten deploy edilmiş" : "henüz deploy edilmemiş (bu işlemde deploy olacak)"}`);

  const balance = await token.balanceOf(accountAddress);
  if (balance === 0n) {
    throw new Error(`Bu hesabın (${accountAddress}) hiç ${symbol} bakiyesi yok — süpürülecek bir şey yok.`);
  }
  const amount = process.env.AMOUNT_TOKENS ? ethers.parseUnits(process.env.AMOUNT_TOKENS, decimals) : balance;
  console.log(`Hesap bakiyesi:    ${ethers.formatUnits(balance, decimals)} ${symbol}`);
  console.log(`Süpürülecek:       ${ethers.formatUnits(amount, decimals)} ${symbol}`);

  // 1) Whitelist kontrolü — henüz sponsorlu değilse ekle.
  const alreadySponsored = await paymaster.sponsoredAccounts(accountAddress);
  if (!alreadySponsored) {
    console.log(`\nBu hesap henüz sponsorluk listesinde değil. Ekleniyor...`);
    const wlTx = await paymaster.connect(roles.sponsorX).setSponsoredAccount(accountAddress, true);
    const wlReceipt = await wlTx.wait();
    console.log(`Whitelist işlemi tamamlandı. Gas kullanımı: ${wlReceipt?.gasUsed}`);
  } else {
    console.log(`\nBu hesap zaten sponsorluk listesinde — whitelist işlemi atlandı (0 ekstra gas).`);
  }

  // 2) UserOperation'ı kur.
  const transferCallData = token.interface.encodeFunctionData("transfer", [recipient, amount]);
  const simpleAccountIface = (await ethers.getContractFactory("SimpleAccount")).interface;
  const callData = simpleAccountIface.encodeFunctionData("execute", [await token.getAddress(), 0, transferCallData]);

  const initCode = isDeployed
    ? "0x"
    : ethers.concat([
        deployment.accountFactory,
        factory.interface.encodeFunctionData("createAccount", [owner.address, salt]),
      ]);

  const feeData = await ethers.provider.getFeeData();
  const unsignedOp = buildUserOp({
    sender: accountAddress,
    nonce: await entryPoint.getNonce(accountAddress, 0),
    callData,
    paymaster: deployment.paymaster,
    maxFeePerGas: feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei"),
    maxPriorityFeePerGas: feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei"),
    gasLimits: isDeployed ? undefined : { verificationGasLimit: 500_000n },
  });
  const userOp = { ...unsignedOp, initCode };

  const needed = requiredPrefund(userOp);
  const deposit = await paymaster.getDeposit();
  console.log(`\nGerekli ön ödeme: ${ethers.formatEther(needed)} ETH`);
  console.log(`Paymaster depozitosu: ${ethers.formatEther(deposit)} ETH`);
  if (deposit < needed) {
    throw new Error(`Paymaster depozitosu yetersiz. Yatırın: npm run fund:sepolia`);
  }

  // 3) Owner imzalar, relayer gönderir.
  const signed = await signUserOp(userOp, owner, {
    getUserOpHash: (op) => entryPoint.getUserOpHash(op as never),
  });

  console.log(`\nRelayer handleOps() çağırıyor...`);
  const depositBefore = await entryPoint.balanceOf(deployment.paymaster);
  const tx = await entryPoint.connect(roles.relayer).handleOps([signed as never], await roles.relayer.getAddress());
  const receipt = await tx.wait();
  const depositAfter = await entryPoint.balanceOf(deployment.paymaster);

  if (!receipt || receipt.status !== 1) {
    throw new Error("İşlem başarısız oldu.");
  }

  console.log(`\n--- SONUÇ ---`);
  console.log(`Başarılı: evet`);
  console.log(`Hedefin yeni bakiyesi: ${ethers.formatUnits(await token.balanceOf(recipient), decimals)} ${symbol}`);
  console.log(`Hesabın ETH'i (hep 0 olmalı): ${ethers.formatEther(await ethers.provider.getBalance(accountAddress))} ETH`);
  console.log(`Owner'ın ETH'i (hep 0 olmalı): ${ethers.formatEther(await ethers.provider.getBalance(owner.address))} ETH`);
  console.log(`Paymaster'dan düşen gas: ${ethers.formatEther(depositBefore - depositAfter)} ETH`);
  console.log(`\nTransaction hash: ${receipt.hash}`);

  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const explorer = etherscanTxUrl(chainId, receipt.hash);
  if (explorer) console.log(`Etherscan: ${explorer}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
