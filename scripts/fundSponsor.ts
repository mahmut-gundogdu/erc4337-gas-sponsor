import { ethers, network } from "hardhat";
import { resolveRoles } from "./lib/roles";
import { loadDeployment } from "./lib/deployments";

/**
 * Sponsor X'in EntryPoint'teki depozitosunu hedef seviyeye tamamlar.
 *
 * Sadece ETH ile ilgilenir — token basmaz (bkz. mintTokens.ts). Ve her
 * çalıştırmada koşulsuz ETH eklemez: depozito zaten hedefi karşılıyorsa
 * hiçbir işlem göndermez. Bu sayede test ETH'i sınırlıyken bu script'i
 * güvenle tekrar tekrar çalıştırabilirsiniz.
 */
const TARGET_DEPOSIT_ETH = process.env.SPONSOR_DEPOSIT_ETH ?? "0.02";

async function main() {
  const deployment = loadDeployment();
  if (!deployment) {
    throw new Error(
      `'${network.name}' ağı için deployment kaydı bulunamadı.\nÖnce şunu çalıştırın: npx hardhat run scripts/deploy.ts --network ${network.name}`
    );
  }

  const roles = await resolveRoles();
  const paymaster = await ethers.getContractAt("PaymasterContract", deployment.paymaster, roles.sponsorX);

  const target = ethers.parseEther(TARGET_DEPOSIT_ETH);
  const current = await paymaster.getDeposit();

  console.log(`\nAğ: ${network.name}`);
  console.log(`Paymaster:          ${deployment.paymaster}`);
  console.log(`Mevcut depozito:    ${ethers.formatEther(current)} ETH`);
  console.log(`Hedef depozito:     ${ethers.formatEther(target)} ETH`);

  if (current >= target) {
    console.log(`\nDepozito zaten hedefi karşılıyor — hiçbir ETH gönderilmedi.`);
    console.log(`Daha yüksek bir hedef istiyorsanız: SPONSOR_DEPOSIT_ETH=0.05 npm run fund:sepolia`);
    return;
  }

  const topUp = target - current;
  console.log(`\nEksik: ${ethers.formatEther(topUp)} ETH yatırılıyor...`);
  const tx = await paymaster.deposit({ value: topUp });
  await tx.wait();

  const after = await paymaster.getDeposit();
  console.log(`Yeni depozito:      ${ethers.formatEther(after)} ETH`);
  console.log(`\nSıradaki adım: npm run mint:sepolia  (token basmak için)`);
  console.log(`           ya da: npx hardhat run scripts/demonstrateMetaTx.ts --network ${network.name}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
