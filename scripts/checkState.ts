import { ethers, network } from "hardhat";
import { loadDeployment } from "./lib/deployments";

/**
 * Deploy edilmiş sistemin anlık durumunu raporlar.
 *
 * Demo sonrası "gerçekten böyle mi olmuş?" sorusunu zincirden okuyarak
 * cevaplar. Sunum sırasında canlı göstermek için de kullanışlıdır.
 */
async function main() {
  const d = loadDeployment();
  if (!d) {
    throw new Error(`'${network.name}' için deployment kaydı yok.`);
  }

  const token = await ethers.getContractAt("TestToken", d.testToken);
  const entryPoint = await ethers.getContractAt("IEntryPoint", d.entryPoint);
  const paymaster = await ethers.getContractAt("PaymasterContract", d.paymaster);

  const dec = await token.decimals();
  const sym = await token.symbol();
  const t = (v: bigint) => `${ethers.formatUnits(v, dec)} ${sym}`;
  const e = (v: bigint) => `${ethers.formatEther(v)} ETH`;
  const bal = (a: string) => ethers.provider.getBalance(a);

  console.log(`\nAğ: ${network.name}\n`);

  console.log("TOKEN BAKİYELERİ");
  console.log(`  A (SimpleAccount)  ${d.simpleAccountA}  ${t(await token.balanceOf(d.simpleAccountA))}`);
  console.log(`  B (normal EOA)     ${d.recipientB}  ${t(await token.balanceOf(d.recipientB))}`);

  console.log("\nETH BAKİYELERİ");
  const ownerBalance = await bal(d.accountOwnerA);
  console.log(`  A (SimpleAccount)  ${e(await bal(d.simpleAccountA))}`);
  console.log(
    `  A'nın sahibi       ${e(ownerBalance)}` + (ownerBalance === 0n ? "   ← 0, kanıt için ideal" : "   ← 0 OLMALIYDI")
  );
  console.log(`  Sponsor X          ${e(await bal(d.sponsorX))}`);

  console.log("\nSPONSORLUK");
  console.log(`  Paymaster depozitosu     ${e(await entryPoint.balanceOf(d.paymaster))}`);
  console.log(`  Toplam üstlenilen gas    ${e(await paymaster.totalGasSponsored())}`);
  console.log(`  A sponsorlu mu?          ${await paymaster.sponsoredAccounts(d.simpleAccountA)}`);
  console.log(`  A'nın nonce'u            ${await entryPoint.getNonce(d.simpleAccountA, 0)}`);
  console.log("");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
