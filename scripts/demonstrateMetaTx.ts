import { ethers, network } from "hardhat";
import { resolveRoles, getOrDeployEntryPoint, isLocalNetwork, type Roles } from "./lib/roles";
import { loadDeployment, saveDeployment, etherscanTxUrl, type DeploymentRecord } from "./lib/deployments";
import { buildUserOp, signUserOp, requiredPrefund } from "./lib/userOp";

/**
 * ============================================================================
 *  ANA DEMO — Sponsorlu Meta Transaction
 * ============================================================================
 *
 *  Kanıtlamak istediğimiz iddia:
 *
 *      A cüzdanının HİÇ ETH'i olmadan B'ye token gönderebilmesi ve
 *      gas faturasının sponsor X tarafından karşılanması.
 *
 *  Akış:
 *
 *      ownerA (EOA, 0 ETH)
 *          │  UserOperation imzalar — zincire hiçbir şey göndermez
 *          ▼
 *      relayer ──handleOps()──▶ EntryPoint
 *                                   │
 *                                   ├─ 1. A.validateUserOp()      → imza doğru mu?
 *                                   ├─ 2. Paymaster.validate...() → parasını ödüyor musun?
 *                                   ├─ 3. A.execute()             → token transferi
 *                                   └─ 4. Paymaster.postOp()      → gerçek maliyet raporlanır
 *                                        └─ maliyet, X'in depozitosundan düşülür
 */

const TRANSFER_AMOUNT_TOKENS = process.env.TRANSFER_AMOUNT_TOKENS ?? "25";
const LOCAL_SPONSOR_DEPOSIT = ethers.parseEther("1");
const LOCAL_MINT_TOKENS = "1000";

function heading(title: string) {
  console.log(`\n${"─".repeat(72)}\n  ${title}\n${"─".repeat(72)}`);
}

/**
 * ADIM 1-3: Hesapları hazırla, kontratları deploy et, sponsoru fonla.
 *
 * Kayıtlı bir deployment varsa ve o adreslerde hâlâ kod duruyorsa yeniden
 * kullanılır — Sepolia'da her demoda yeniden deploy edip testnet ETH'i
 * harcamamak için. Kod yoksa (örneğin `hardhat` ağı her çalıştırmada sıfırlanır)
 * baştan kurulum yapılır. Böylece ağ türüne göre özel durum yazmaya gerek kalmaz.
 */
async function setup(roles: Roles): Promise<DeploymentRecord> {
  const existing = loadDeployment();
  if (existing && (await ethers.provider.getCode(existing.simpleAccountA)) !== "0x") {
    console.log(`Mevcut deployment kullanılıyor: deployments/${network.name}.json`);
    return existing;
  }

  heading("ADIM 1-3  Kurulum: hesaplar, kontratlar, sponsor fonlaması");

  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const ownerAAddress = await roles.ownerA.getAddress();

  const entryPointAddress = await getOrDeployEntryPoint(roles.deployer);
  console.log(`EntryPoint v0.6:  ${entryPointAddress}`);

  const token = await (await ethers.getContractFactory("TestToken", roles.deployer)).deploy();
  await token.waitForDeployment();
  console.log(`TestToken:        ${await token.getAddress()}`);

  // Gerçek hesaplar hiçbir zaman doğrudan deploy edilmez — hepsi factory
  // üzerinden 45 byte'lık bir proxy olarak yaratılır (bkz. SimpleAccountFactory.sol).
  const factory = await (
    await ethers.getContractFactory("SimpleAccountFactory", roles.deployer)
  ).deploy(entryPointAddress);
  await factory.waitForDeployment();
  console.log(`AccountFactory:   ${await factory.getAddress()}`);

  const ACCOUNT_SALT = 0n;
  const accountAAddress = await factory.computeAccountAddress(ownerAAddress, ACCOUNT_SALT);
  await (await factory.createAccount(ownerAAddress, ACCOUNT_SALT)).wait();
  const accountA = await ethers.getContractAt("SimpleAccount", accountAAddress);
  console.log(`SimpleAccount A:  ${accountAAddress}`);

  const paymaster = await (
    await ethers.getContractFactory("PaymasterContract", roles.sponsorX)
  ).deploy(entryPointAddress);
  await paymaster.waitForDeployment();
  console.log(`Paymaster:        ${await paymaster.getAddress()}`);

  // Sponsorluk politikası: sadece A'nın hesabı bu paymaster'ı kullanabilir.
  await (await paymaster.connect(roles.sponsorX).setSponsoredAccount(await accountA.getAddress(), true)).wait();

  // Sponsor X depozitoyu yatırır — gas ücreti buradan düşecek.
  await (await paymaster.connect(roles.sponsorX).deposit({ value: LOCAL_SPONSOR_DEPOSIT })).wait();
  console.log(`\nSponsor X depozito yatırdı: ${ethers.formatEther(LOCAL_SPONSOR_DEPOSIT)} ETH`);

  // A'ya transfer edilecek token'lar basılır.
  const decimals = await token.decimals();
  await (
    await token.connect(roles.deployer).mint(await accountA.getAddress(), ethers.parseUnits(LOCAL_MINT_TOKENS, decimals))
  ).wait();
  console.log(`A'ya ${LOCAL_MINT_TOKENS} ${await token.symbol()} basıldı`);

  const record: DeploymentRecord = {
    network: network.name,
    chainId,
    entryPoint: entryPointAddress,
    testToken: await token.getAddress(),
    accountFactory: await factory.getAddress(),
    simpleAccountA: await accountA.getAddress(),
    paymaster: await paymaster.getAddress(),
    accountOwnerA: ownerAAddress,
    sponsorX: await roles.sponsorX.getAddress(),
    recipientB: roles.walletB,
    deployedAt: new Date().toISOString(),
  };
  saveDeployment(record);
  return record;
}

async function demonstrateMetaTx() {
  const roles = await resolveRoles();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);

  console.log(`\n╔${"═".repeat(70)}╗`);
  console.log(`║  ERC-4337 Sponsorlu Meta Transaction Demosu`.padEnd(71) + "║");
  console.log(`║  Ağ: ${network.name} (chainId ${chainId})`.padEnd(71) + "║");
  console.log(`╚${"═".repeat(70)}╝`);

  const deployment = await setup(roles);

  const entryPoint = await ethers.getContractAt("IEntryPoint", deployment.entryPoint, roles.relayer);
  const token = await ethers.getContractAt("TestToken", deployment.testToken);
  const accountA = await ethers.getContractAt("SimpleAccount", deployment.simpleAccountA);
  const paymaster = await ethers.getContractAt("PaymasterContract", deployment.paymaster);

  const decimals = await token.decimals();
  const symbol = await token.symbol();
  const amount = ethers.parseUnits(TRANSFER_AMOUNT_TOKENS, decimals);
  const recipientB = deployment.recipientB;
  const ownerAAddress = await roles.ownerA.getAddress();

  // ── ADIM 4: Sponsorlu işlemi çalıştır ───────────────────────────────────
  heading("ADIM 4  Sponsorlu UserOperation oluştur, imzala ve gönder");

  const before = {
    aTokens: await token.balanceOf(deployment.simpleAccountA),
    bTokens: await token.balanceOf(recipientB),
    aEth: await ethers.provider.getBalance(deployment.simpleAccountA),
    ownerAEth: await ethers.provider.getBalance(ownerAAddress),
    sponsorDeposit: await entryPoint.balanceOf(deployment.paymaster),
  };

  if (before.aTokens < amount) {
    throw new Error(
      `A'nın bakiyesi yetersiz (${ethers.formatUnits(before.aTokens, decimals)} ${symbol}).\n` +
        `Önce token basın: npx hardhat run scripts/mintTokens.ts --network ${network.name}`
    );
  }

  // İç çağrı: token.transfer(B, amount)
  const transferCallData = token.interface.encodeFunctionData("transfer", [recipientB, amount]);
  // Dış çağrı: A.execute(token, 0, transferCallData)
  const callData = accountA.interface.encodeFunctionData("execute", [deployment.testToken, 0, transferCallData]);

  const feeData = await ethers.provider.getFeeData();
  const maxFeePerGas = feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei");
  const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei");

  const unsignedOp = buildUserOp({
    sender: deployment.simpleAccountA,
    nonce: await entryPoint.getNonce(deployment.simpleAccountA, 0),
    callData,
    // paymasterAndData'nın dolu olması "bu operasyonun gas'ını paymaster ödesin" demektir.
    paymaster: deployment.paymaster,
    maxFeePerGas,
    maxPriorityFeePerGas,
  });

  const needed = requiredPrefund(unsignedOp);
  console.log(`Gerekli ön ödeme:   ${ethers.formatEther(needed)} ETH`);
  console.log(`Sponsor depozitosu: ${ethers.formatEther(before.sponsorDeposit)} ETH`);
  if (before.sponsorDeposit < needed) {
    throw new Error(
      `Sponsor depozitosu yetersiz. Yatırın: npx hardhat run scripts/fundSponsor.ts --network ${network.name}`
    );
  }

  // A'nın sahibi operasyonu imzalar — bu bir Ethereum işlemi DEĞİL, sadece imzalı bir niyet.
  const userOp = await signUserOp(unsignedOp, roles.ownerA, {
    getUserOpHash: (op) => entryPoint.getUserOpHash(op as never),
  });
  const userOpHash = await entryPoint.getUserOpHash(userOp as never);
  console.log(`\nUserOperation imzalandı (imzalayan: ${ownerAAddress})`);
  console.log(`UserOpHash: ${userOpHash}`);

  // Relayer, bundler'ın gönderim rolünü üstlenerek operasyonu zincire iletir.
  console.log(`\nRelayer handleOps() çağırıyor...`);
  const tx = await entryPoint.connect(roles.relayer).handleOps([userOp as never], await roles.relayer.getAddress());
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) {
    throw new Error("İşlem başarısız oldu.");
  }

  // EntryPoint'in yaydığı UserOperationEvent, gerçek gas maliyetini içerir.
  const userOpEvent = receipt.logs
    .map((log) => {
      try {
        return entryPoint.interface.parseLog({ topics: [...log.topics], data: log.data });
      } catch {
        return null;
      }
    })
    .find((parsed) => parsed?.name === "UserOperationEvent");

  // ── ADIM 5: Sonuçları doğrula ───────────────────────────────────────────
  heading("ADIM 5  Doğrulama");

  const after = {
    aTokens: await token.balanceOf(deployment.simpleAccountA),
    bTokens: await token.balanceOf(recipientB),
    aEth: await ethers.provider.getBalance(deployment.simpleAccountA),
    ownerAEth: await ethers.provider.getBalance(ownerAAddress),
    sponsorDeposit: await entryPoint.balanceOf(deployment.paymaster),
  };

  const fmtT = (v: bigint) => `${ethers.formatUnits(v, decimals)} ${symbol}`;
  const fmtE = (v: bigint) => `${ethers.formatEther(v)} ETH`;

  console.log(`\n  ${"".padEnd(34)} ${"ÖNCE".padEnd(22)} SONRA`);
  console.log(`  ${"─".repeat(70)}`);
  console.log(`  A token bakiyesi${"".padEnd(18)} ${fmtT(before.aTokens).padEnd(22)} ${fmtT(after.aTokens)}`);
  console.log(`  B token bakiyesi${"".padEnd(18)} ${fmtT(before.bTokens).padEnd(22)} ${fmtT(after.bTokens)}`);
  console.log(`  A ETH bakiyesi${"".padEnd(20)} ${fmtE(before.aEth).padEnd(22)} ${fmtE(after.aEth)}`);
  console.log(`  A'nın sahibi ETH${"".padEnd(18)} ${fmtE(before.ownerAEth).padEnd(22)} ${fmtE(after.ownerAEth)}`);
  console.log(
    `  Sponsor depozitosu${"".padEnd(16)} ${fmtE(before.sponsorDeposit).padEnd(22)} ${fmtE(after.sponsorDeposit)}`
  );

  const tokensMoved = after.bTokens - before.bTokens === amount;
  const aSpentNoEth = after.aEth === before.aEth && after.ownerAEth === before.ownerAEth;
  const sponsorPaid = after.sponsorDeposit < before.sponsorDeposit;
  const gasCost = before.sponsorDeposit - after.sponsorDeposit;

  console.log(`\n  Kontroller:`);
  console.log(`    ${tokensMoved ? "✓" : "✗"} B tam olarak ${fmtT(amount)} aldı`);
  console.log(`    ${aSpentNoEth ? "✓" : "✗"} A hiç ETH harcamadı (ne kontrat ne de sahibi)`);
  console.log(`    ${sponsorPaid ? "✓" : "✗"} Gas ücreti sponsorun depozitosundan düşüldü`);

  if (!tokensMoved || !aSpentNoEth || !sponsorPaid) {
    throw new Error("Doğrulama başarısız — yukarıdaki kontrollere bakın.");
  }

  heading("SONUÇ");
  console.log(`  Transaction successful!`);
  console.log(`  Gas paid by sponsor: ${deployment.sponsorX}`);
  console.log(`    (kaynak: Paymaster ${deployment.paymaster} adresinin EntryPoint depozitosu)`);
  console.log(`\n  Sponsorun üstlendiği gas:  ${fmtE(gasCost)}`);
  if (userOpEvent) {
    console.log(`  UserOperationEvent.actualGasCost: ${fmtE(userOpEvent.args.actualGasCost)}`);
    console.log(`  UserOperationEvent.success:       ${userOpEvent.args.success}`);
  }
  console.log(`\n  Transaction hash: ${receipt.hash}`);

  const explorerUrl = etherscanTxUrl(chainId, receipt.hash);
  if (explorerUrl) {
    console.log(`  Etherscan:        ${explorerUrl}`);
  } else {
    console.log(`  (Local ağ — Etherscan bağlantısı yok. Sepolia için: --network sepolia)`);
  }
  console.log("");
}

demonstrateMetaTx().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
