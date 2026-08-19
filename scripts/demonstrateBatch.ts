import { ethers, network } from "hardhat";
import { resolveRoles } from "./lib/roles";
import { etherscanTxUrl } from "./lib/deployments";
import { ensureDeployment, heading } from "./lib/setup";
import { buildUserOp, signUserOp } from "./lib/userOp";
import { estimateUserOpGas } from "./lib/gas";

/**
 * ============================================================================
 *  DEMO — Batch Operations (bonus)
 * ============================================================================
 *
 *  İddia: birden fazla transfer, TEK bir UserOperation içinde yapılabilir ve
 *  faturayı yine sponsor öder.
 *
 *  Script iki yolu da çalıştırıp maliyeti karşılaştırır:
 *
 *      A) 3 alıcıya 3 AYRI UserOperation
 *      B) 3 alıcıya TEK UserOperation (SimpleAccount.executeBatch)
 *
 *  Fark, ERC-4337'nin operasyon başına sabit maliyetinden gelir: her
 *  UserOperation için imza doğrulama, paymaster doğrulama, postOp ve nonce
 *  güncellemesi bir kez daha ödenir. Batch'te bunlar tek sefere iner.
 *
 *  Çalıştırmak için:
 *      npm run demo:batch              (local, anahtarsız)
 *      npm run demo:batch:sepolia      (gerçek zincir)
 */

const AMOUNT_PER_RECIPIENT = process.env.BATCH_AMOUNT_TOKENS ?? "5";
const RECIPIENT_COUNT = 3;

async function main() {
  const roles = await resolveRoles();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);

  console.log(`\n╔${"═".repeat(70)}╗`);
  console.log(`║  Batch Operations Demosu (bonus)`.padEnd(71) + "║");
  console.log(`║  Ağ: ${network.name} (chainId ${chainId})`.padEnd(71) + "║");
  console.log(`╚${"═".repeat(70)}╝`);

  const deployment = await ensureDeployment(roles);

  const entryPoint = await ethers.getContractAt("IEntryPoint", deployment.entryPoint, roles.relayer);
  const token = await ethers.getContractAt("TestToken", deployment.testToken);
  const accountA = await ethers.getContractAt("SimpleAccount", deployment.simpleAccountA);

  const decimals = await token.decimals();
  const symbol = await token.symbol();
  const amount = ethers.parseUnits(AMOUNT_PER_RECIPIENT, decimals);

  // Alıcılar: her çalıştırmada taze adresler — bakiye farkı tartışmasız görünsün.
  const recipients = Array.from({ length: RECIPIENT_COUNT }, () => ethers.Wallet.createRandom().address);

  const relayerAddress = await roles.relayer.getAddress();
  const feeData = await ethers.provider.getFeeData();
  const maxFeePerGas = feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei");
  const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei");

  /** İmzalı bir operasyonu zincire gönderir ve sponsorun ödediği gas'ı döner. */
  async function send(callData: string): Promise<bigint> {
    const gasLimits = await estimateUserOpGas({
      entryPoint: deployment.entryPoint,
      sender: deployment.simpleAccountA,
      callData,
    });
    const unsignedOp = buildUserOp({
      sender: deployment.simpleAccountA,
      nonce: await entryPoint.getNonce(deployment.simpleAccountA, 0),
      callData,
      paymaster: deployment.paymaster,
      maxFeePerGas,
      maxPriorityFeePerGas,
      gasLimits,
    });
    const userOp = await signUserOp(unsignedOp, roles.ownerA, {
      getUserOpHash: (op) => entryPoint.getUserOpHash(op as never),
    });

    const depositBefore = await entryPoint.balanceOf(deployment.paymaster);
    const tx = await entryPoint.connect(roles.relayer).handleOps([userOp as never], relayerAddress);
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error("İşlem başarısız oldu.");
    const depositAfter = await entryPoint.balanceOf(deployment.paymaster);

    const url = etherscanTxUrl(chainId, receipt.hash);
    console.log(`  tx: ${receipt.hash}${url ? `\n      ${url}` : ""}`);
    // Sponsorun depozitosundaki azalma = o operasyonun sponsora maliyeti.
    return depositBefore - depositAfter;
  }

  const needed = amount * BigInt(RECIPIENT_COUNT) * 2n; // iki senaryo çalıştırılacak
  const balance = await token.balanceOf(deployment.simpleAccountA);
  if (balance < needed) {
    throw new Error(
      `A'nın bakiyesi yetersiz (${ethers.formatUnits(balance, decimals)} ${symbol}, gereken ` +
        `${ethers.formatUnits(needed, decimals)}). Önce token basın: npm run mint:sepolia`
    );
  }

  // ── A) Ayrı ayrı ────────────────────────────────────────────────────────
  heading(`A) ${RECIPIENT_COUNT} alıcıya ${RECIPIENT_COUNT} AYRI UserOperation`);

  let separateCost = 0n;
  for (const recipient of recipients) {
    const transferData = token.interface.encodeFunctionData("transfer", [recipient, amount]);
    const callData = accountA.interface.encodeFunctionData("execute", [deployment.testToken, 0, transferData]);
    separateCost += await send(callData);
  }
  console.log(`\n  Toplam sponsor maliyeti: ${ethers.formatEther(separateCost)} ETH`);

  // ── B) Tek batch ────────────────────────────────────────────────────────
  heading(`B) Aynı ${RECIPIENT_COUNT} transfer, TEK UserOperation (executeBatch)`);

  const batchRecipients = Array.from({ length: RECIPIENT_COUNT }, () => ethers.Wallet.createRandom().address);
  const targets = batchRecipients.map(() => deployment.testToken);
  const calls = batchRecipients.map((recipient) =>
    token.interface.encodeFunctionData("transfer", [recipient, amount])
  );
  const batchCallData = accountA.interface.encodeFunctionData("executeBatch", [targets, calls]);
  const batchCost = await send(batchCallData);
  console.log(`\n  Toplam sponsor maliyeti: ${ethers.formatEther(batchCost)} ETH`);

  // ── Doğrulama ───────────────────────────────────────────────────────────
  heading("DOĞRULAMA");

  const fmt = (v: bigint) => `${ethers.formatUnits(v, decimals)} ${symbol}`;
  let allReceived = true;
  for (const recipient of batchRecipients) {
    const received = await token.balanceOf(recipient);
    const ok = received === amount;
    allReceived &&= ok;
    console.log(`  ${ok ? "✓" : "✗"} ${recipient}  ${fmt(received)}`);
  }

  const ownerEth = await ethers.provider.getBalance(await roles.ownerA.getAddress());
  const accountEth = await ethers.provider.getBalance(deployment.simpleAccountA);
  console.log(`\n  A'nın ETH bakiyesi:        ${ethers.formatEther(accountEth)} ETH`);
  console.log(`  A'nın sahibinin ETH'i:     ${ethers.formatEther(ownerEth)} ETH`);

  const saved = separateCost - batchCost;
  const percent = separateCost === 0n ? 0n : (saved * 100n) / separateCost;

  console.log(`\n  ${RECIPIENT_COUNT} ayrı operasyon:  ${ethers.formatEther(separateCost)} ETH`);
  console.log(`  1 batch operasyon:  ${ethers.formatEther(batchCost)} ETH`);
  console.log(
    saved > 0n
      ? `  Tasarruf:           ${ethers.formatEther(saved)} ETH  (%${percent})`
      : `  Bu ağ koşullarında batch daha ucuz çıkmadı.`
  );

  if (!allReceived) {
    throw new Error("Doğrulama başarısız — alıcıların hepsi token almadı.");
  }
  console.log(`\n  Transaction successful! Gas paid by sponsor: ${deployment.sponsorX}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
