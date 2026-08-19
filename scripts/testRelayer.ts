import { ethers, network } from "hardhat";
import { loadDeployment, etherscanTxUrl } from "./lib/deployments";

/**
 * Relayer sunucusunu uçtan uca test eder — frontend'in yaptığının aynısını
 * script tarafından yaparak.
 *
 * Frontend'de MetaMask'in üstlendiği rolü burada rastgele bir cüzdan üstlenir:
 * UserOperation'ı imzalar (zincire hiçbir şey göndermeden), sonra imzalı
 * operasyonu relayer'a POST eder.
 *
 * Çalıştırmadan önce relayer açık olmalı:  npm run relayer
 *
 * Kullanım:
 *   npx hardhat run scripts/testRelayer.ts --network sepolia
 */
const RELAYER_URL = process.env.RELAYER_URL ?? "http://localhost:3001";
const MINT_AMOUNT = "50";
const TRANSFER_AMOUNT = "10";

async function main() {
  const deployment = loadDeployment();
  if (!deployment?.accountFactory) throw new Error("deployments/sepolia.json bulunamadı veya factory yok.");

  // 1) Relayer ayakta mı?
  const cfgRes = await fetch(`${RELAYER_URL}/config`).catch(() => null);
  if (!cfgRes?.ok) {
    throw new Error(`Relayer'a ulaşılamadı (${RELAYER_URL}). Ayrı terminalde: npm run relayer`);
  }
  const cfg = await cfgRes.json();
  console.log(`\nRelayer ayakta. Paymaster depozitosu: ${ethers.formatEther(cfg.paymasterDeposit)} ETH`);

  const [funded] = await ethers.getSigners();
  const factory = await ethers.getContractAt("SimpleAccountFactory", deployment.accountFactory);
  const token = await ethers.getContractAt("TestToken", deployment.testToken, funded);
  const entryPoint = await ethers.getContractAt("IEntryPoint", deployment.entryPoint);
  const decimals = await token.decimals();

  // 2) Yeni bir "MetaMask kullanıcısı" taklit et — sıfır ETH'li taze cüzdan.
  const owner = ethers.Wallet.createRandom().connect(ethers.provider);
  const accountAddress = await factory.computeAccountAddress(owner.address, 0n);
  const isDeployed = (await ethers.provider.getCode(accountAddress)) !== "0x";

  console.log(`\nSimüle edilen kullanıcı (MetaMask yerine):`);
  console.log(`  owner:          ${owner.address}`);
  console.log(`  owner ETH:      ${ethers.formatEther(await ethers.provider.getBalance(owner.address))} ETH`);
  console.log(`  akıllı hesap:   ${accountAddress}`);
  console.log(`  deploy durumu:  ${isDeployed ? "var" : "henüz yok"}`);

  // 3) Hesaba token bas (gerçekte müşteri kendi gönderirdi).
  console.log(`\n${MINT_AMOUNT} token basılıyor...`);
  await (await token.mint(accountAddress, ethers.parseUnits(MINT_AMOUNT, decimals))).wait();

  // 4) UserOperation'ı kur — frontend/src/lib/userOp.ts ile aynı mantık.
  const recipient = ethers.Wallet.createRandom().address;
  const amount = ethers.parseUnits(TRANSFER_AMOUNT, decimals);
  const innerCallData = token.interface.encodeFunctionData("transfer", [recipient, amount]);
  const simpleAccountIface = (await ethers.getContractFactory("SimpleAccount")).interface;
  const callData = simpleAccountIface.encodeFunctionData("execute", [deployment.testToken, 0, innerCallData]);

  const initCode = isDeployed
    ? "0x"
    : ethers.concat([
        deployment.accountFactory,
        factory.interface.encodeFunctionData("createAccount", [owner.address, 0n]),
      ]);

  const feeData = await ethers.provider.getFeeData();
  const userOp = {
    sender: accountAddress,
    nonce: (await entryPoint.getNonce(accountAddress, 0)).toString(),
    initCode,
    callData,
    callGasLimit: "200000",
    verificationGasLimit: isDeployed ? "200000" : "500000",
    preVerificationGas: "60000",
    maxFeePerGas: (feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei")).toString(),
    maxPriorityFeePerGas: (feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei")).toString(),
    paymasterAndData: deployment.paymaster,
    signature: "0x",
  };

  // 5) İmzala — MetaMask'in "Sign Message" adımının karşılığı. Zincire hiçbir şey gitmez.
  const userOpHash = await entryPoint.getUserOpHash(userOp as never);
  userOp.signature = await owner.signMessage(ethers.getBytes(userOpHash));
  console.log(`\nUserOperation imzalandı (gas harcanmadı). Hash: ${userOpHash}`);

  // 6) Relayer'a gönder.
  console.log(`Relayer'a POST ediliyor...`);
  const res = await fetch(`${RELAYER_URL}/relay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userOp }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Relayer hatası: ${data.error}`);

  // 7) Sonuçları doğrula.
  const recipientBalance = await token.balanceOf(recipient);
  const ownerEth = await ethers.provider.getBalance(owner.address);
  const deployedNow = (await ethers.provider.getCode(accountAddress)) !== "0x";

  console.log(`\n--- SONUÇ ---`);
  console.log(`  Alıcının bakiyesi:      ${ethers.formatUnits(recipientBalance, decimals)} token`);
  console.log(`  Hesap deploy edildi mi: ${deployedNow ? "evet" : "hayır"}`);
  console.log(`  Owner'ın ETH'i:         ${ethers.formatEther(ownerEth)} ETH  (0 olmalı)`);
  console.log(`\n  Transaction: ${data.txHash}`);
  const url = etherscanTxUrl(Number(deployment.chainId), data.txHash);
  if (url) console.log(`  Etherscan:   ${url}`);

  if (recipientBalance !== amount) throw new Error("Alıcı beklenen tutarı almadı!");
  if (ownerEth !== 0n) throw new Error("Owner ETH harcamış olmamalıydı!");
  console.log(`\n  Tüm kontroller geçti — relayer yolu çalışıyor.\n`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
