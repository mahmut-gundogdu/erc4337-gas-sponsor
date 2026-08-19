import { ethers } from "hardhat";
import { buildUserOp, signUserOp } from "./lib/userOp";

/**
 * ============================================================================
 *  DEMO — Counterfactual Deployment
 * ============================================================================
 *
 *  Sorulan soruyu tek komutla, adım adım konsola yazdırarak kanıtlıyor:
 *
 *    1. A'nın adresi, hiçbir kontrat deploy edilmeden hesaplanabilir mi?
 *    2. O adrese, kontrat yokken token gönderilebilir mi?
 *    3. A ilk kez para göndermek istediğinde, TEK bir sponsorlu işlemde
 *       hem kontrat deploy olur hem transfer olur mu?
 *    4. İkinci işlemde deploy maliyeti tekrar ödenir mi (hayır)?
 *
 *  Çalıştırmak için:  npx hardhat run scripts/demonstrateCounterfactual.ts
 */

const SALT = 0n;
const MINT_AMOUNT = 1000_000000n; // 1000 TUSD (6 decimals)
const TRANSFER_AMOUNT = 25_000000n; // 25 TUSD
const SPONSOR_DEPOSIT = ethers.parseEther("1");

function heading(title: string) {
  console.log(`\n${"─".repeat(72)}\n  ${title}\n${"─".repeat(72)}`);
}

async function main() {
  const [deployer, sponsorX, relayer, walletB] = await ethers.getSigners();
  // A'nın sahibi: sıfır bakiyeli taze bir cüzdan.
  const ownerA = ethers.Wallet.createRandom().connect(ethers.provider);

  console.log(`\n╔${"═".repeat(70)}╗`);
  console.log(`║  Counterfactual Deployment Demosu`.padEnd(71) + "║");
  console.log(`╚${"═".repeat(70)}╝`);
  console.log(`\nA'nın sahibi (owner): ${ownerA.address}`);
  console.log(`B (alıcı):            ${walletB.address}`);

  // ── Kurulum ────────────────────────────────────────────────────────────
  heading("KURULUM  EntryPoint, Factory, Token, Paymaster deploy ediliyor");

  const entryPoint = await (await ethers.getContractFactory("EntryPoint")).deploy();
  const entryPointAddress = await entryPoint.getAddress();
  console.log(`EntryPoint: ${entryPointAddress}`);

  const factory = await (await ethers.getContractFactory("SimpleAccountFactory")).deploy(entryPointAddress);
  const factoryAddress = await factory.getAddress();
  console.log(`Factory:    ${factoryAddress}`);

  const token = await (await ethers.getContractFactory("TestToken")).deploy();
  console.log(`TestToken:  ${await token.getAddress()}`);

  const paymaster = await (await ethers.getContractFactory("PaymasterContract", sponsorX)).deploy(entryPointAddress);
  console.log(`Paymaster:  ${await paymaster.getAddress()}`);

  // ── Adım 1: Adresi hesapla ───────────────────────────────────────────────
  heading("ADIM 1  A'nın adresini hesapla — HİÇ zincire dokunmadan");

  const predicted = await factory.computeAccountAddress(ownerA.address, SALT);
  const codeBefore = await ethers.provider.getCode(predicted);

  console.log(`A'nın hesaplanan adresi: ${predicted}`);
  console.log(`O adreste kod var mı?:   ${codeBefore === "0x" ? "HAYIR — kontrat henüz yok" : "var"}`);

  // ── Adım 2: Kontrat yokken token gönder ─────────────────────────────────
  heading("ADIM 2  Kontrat YOKKEN, o adrese token gönder");

  await (await token.mint(predicted, MINT_AMOUNT)).wait();
  const balanceBefore = await token.balanceOf(predicted);
  const codeStillMissing = await ethers.provider.getCode(predicted);

  console.log(`A'nın token bakiyesi: ${ethers.formatUnits(balanceBefore, 6)} TUSD`);
  console.log(`Kod hâlâ var mı?:     ${codeStillMissing === "0x" ? "HAYIR — para var, kontrat yok" : "var"}`);

  // Sponsor, henüz deploy edilmemiş bu adresi önceden sponsorluk listesine alabilir.
  await (await paymaster.connect(sponsorX).setSponsoredAccount(predicted, true)).wait();
  await (await paymaster.connect(sponsorX).deposit({ value: SPONSOR_DEPOSIT })).wait();
  console.log(`\nSponsor X, henüz deploy edilmemiş bu adresi sponsorluk listesine aldı`);
  console.log(`ve ${ethers.formatEther(SPONSOR_DEPOSIT)} ETH depozito yatırdı.`);

  // ── Adım 3: İlk sponsorlu işlem — deploy + transfer TEK işlemde ─────────
  heading("ADIM 3  İlk sponsorlu işlem: deploy VE transfer aynı anda");

  const simpleAccountInterface = (await ethers.getContractFactory("SimpleAccount")).interface;

  async function sendSponsoredTransfer(initCode: string, label: string) {
    const callData = simpleAccountInterface.encodeFunctionData("execute", [
      await token.getAddress(),
      0,
      token.interface.encodeFunctionData("transfer", [walletB.address, TRANSFER_AMOUNT]),
    ]);

    const feeData = await ethers.provider.getFeeData();
    const unsignedOp = buildUserOp({
      sender: predicted,
      nonce: await entryPoint.getNonce(predicted, 0),
      callData,
      paymaster: await paymaster.getAddress(),
      maxFeePerGas: feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei"),
      maxPriorityFeePerGas: feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei"),
      gasLimits: { verificationGasLimit: 500_000n },
    });
    const userOp = { ...unsignedOp, initCode };
    const signed = await signUserOp(userOp, ownerA, {
      getUserOpHash: (op) => entryPoint.getUserOpHash(op as never),
    });

    const depositBefore = await entryPoint.balanceOf(await paymaster.getAddress());
    const ownerEthBefore = await ethers.provider.getBalance(ownerA.address);

    const tx = await entryPoint.connect(relayer).handleOps([signed as never], await relayer.getAddress());
    const receipt = await tx.wait();

    const depositAfter = await entryPoint.balanceOf(await paymaster.getAddress());
    const ownerEthAfter = await ethers.provider.getBalance(ownerA.address);
    const cost = depositBefore - depositAfter;

    console.log(`\n[${label}]`);
    console.log(`  initCode:              ${initCode === "0x" ? "boş (hesap zaten var)" : "dolu (deploy talimatı içeriyor)"}`);
    console.log(`  İşlem başarılı mı?:    ${receipt?.status === 1 ? "evet" : "HAYIR"}`);
    console.log(`  Sponsordan düşen gas:  ${ethers.formatEther(cost)} ETH`);
    console.log(`  A'nın sahibinin ETH'i: ${ethers.formatEther(ownerEthBefore)} → ${ethers.formatEther(ownerEthAfter)}`);

    return cost;
  }

  const initCode = ethers.concat([
    factoryAddress,
    factory.interface.encodeFunctionData("createAccount", [ownerA.address, SALT]),
  ]);

  const firstCost = await sendSponsoredTransfer(initCode, "1. İŞLEM — deploy + transfer birlikte");

  console.log(`\nDeploy gerçekten oldu mu?`);
  const codeAfter = await ethers.provider.getCode(predicted);
  console.log(`  Kod var mı?:  ${codeAfter === "0x" ? "HAYIR" : "EVET — " + (codeAfter.length - 2) / 2 + " byte"}`);
  const account = await ethers.getContractAt("SimpleAccount", predicted);
  console.log(`  owner():      ${await account.owner()}`);
  console.log(`  beklenen:     ${ownerA.address}`);

  // ── Adım 4: İkinci işlem — deploy maliyeti yok ──────────────────────────
  heading("ADIM 4  İkinci sponsorlu işlem: hesap zaten var, initCode boş");

  const secondCost = await sendSponsoredTransfer("0x", "2. İŞLEM — sadece transfer");

  // ── Sonuç ────────────────────────────────────────────────────────────────
  heading("SONUÇ");

  console.log(`  B'nin bakiyesi:                 ${ethers.formatUnits(await token.balanceOf(walletB.address), 6)} TUSD`);
  console.log(`  A'nın sahibinin ETH'i (hep):    ${ethers.formatEther(await ethers.provider.getBalance(ownerA.address))} ETH`);
  console.log(`\n  1. işlem maliyeti (deploy+transfer): ${ethers.formatEther(firstCost)} ETH`);
  console.log(`  2. işlem maliyeti (sadece transfer):   ${ethers.formatEther(secondCost)} ETH`);
  console.log(`  Fark (deploy'un tek seferlik bedeli):  ${ethers.formatEther(firstCost - secondCost)} ETH`);
  console.log(`\n  A, hayatı boyunca HİÇBİR işlem için ETH'e dokunmadı —`);
  console.log(`  hesabının deploy'u dahil, her şey sponsordan çıktı.\n`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
