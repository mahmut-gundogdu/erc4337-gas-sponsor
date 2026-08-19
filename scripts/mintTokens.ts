import { ethers, network } from "hardhat";
import { resolveRoles } from "./lib/roles";
import { loadDeployment } from "./lib/deployments";

/**
 * Sadece A'nın hesabına token basar. ETH depozitosuna dokunmaz.
 *
 * Test ETH'iniz sınırlıysa ve sadece daha fazla token istiyorsanız bunu
 * kullanın; her çalıştırmada sponsor depozitosunu şişiren fundSponsor.ts'ten
 * farklı olarak bu script hiç ETH harcamaz (sadece token mint eder, gas'ı
 * deployer öder — o da zaten fonlu).
 */
const MINT_AMOUNT_TOKENS = process.env.MINT_AMOUNT_TOKENS ?? "1000";

async function main() {
  const deployment = loadDeployment();
  if (!deployment) {
    throw new Error(
      `'${network.name}' ağı için deployment kaydı bulunamadı.\nÖnce şunu çalıştırın: npx hardhat run scripts/deploy.ts --network ${network.name}`
    );
  }

  const roles = await resolveRoles();
  const token = await ethers.getContractAt("TestToken", deployment.testToken, roles.deployer);
  const decimals = await token.decimals();
  const amount = ethers.parseUnits(MINT_AMOUNT_TOKENS, decimals);

  console.log(`\nAğ: ${network.name}`);
  console.log(`A'nın hesabı: ${deployment.simpleAccountA}`);

  const before = await token.balanceOf(deployment.simpleAccountA);
  console.log(`Mevcut bakiye: ${ethers.formatUnits(before, decimals)} ${await token.symbol()}`);

  console.log(`\n${MINT_AMOUNT_TOKENS} ${await token.symbol()} basılıyor...`);
  const tx = await token.mint(deployment.simpleAccountA, amount);
  await tx.wait();

  const after = await token.balanceOf(deployment.simpleAccountA);
  console.log(`Yeni bakiye:   ${ethers.formatUnits(after, decimals)} ${await token.symbol()}`);
  console.log(`\n(ETH depozitosuna dokunulmadı.)`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
