import { ethers, network } from "hardhat";
import { resolveRoles } from "./lib/roles";
import { loadDeployment } from "./lib/deployments";

/**
 * Verilen (rastgele) bir adrese TestToken basar — o adreste kontrat
 * olup olmadığına bakmaz. "Müşteri bize/başka bir yerden token gönderdi"
 * senaryosunu taklit eder.
 *
 * Kullanım:
 *   TARGET_ADDRESS=0x... AMOUNT_TOKENS=250 npx hardhat run scripts/mintTo.ts --network sepolia
 */
async function main() {
  const target = process.env.TARGET_ADDRESS;
  if (!target || !ethers.isAddress(target)) {
    throw new Error("TARGET_ADDRESS ortam değişkeni geçerli bir adres olmalı.\nÖrnek: TARGET_ADDRESS=0x... npx hardhat run scripts/mintTo.ts --network sepolia");
  }
  const amountTokens = process.env.AMOUNT_TOKENS ?? "100";

  const deployment = loadDeployment();
  if (!deployment) {
    throw new Error(`'${network.name}' ağı için deployment kaydı bulunamadı.`);
  }

  const roles = await resolveRoles();
  const token = await ethers.getContractAt("TestToken", deployment.testToken, roles.deployer);
  const decimals = await token.decimals();
  const amount = ethers.parseUnits(amountTokens, decimals);

  const codeBefore = await ethers.provider.getCode(target);
  console.log(`\nAğ: ${network.name}`);
  console.log(`Hedef adres: ${target}`);
  console.log(`O adreste kod var mı?: ${codeBefore === "0x" ? "HAYIR (henüz deploy edilmemiş — normal, sorun değil)" : "EVET"}`);

  console.log(`\n${amountTokens} ${await token.symbol()} gönderiliyor...`);
  const tx = await token.mint(target, amount);
  await tx.wait();

  const balance = await token.balanceOf(target);
  console.log(`Yeni bakiye: ${ethers.formatUnits(balance, decimals)} ${await token.symbol()}`);
  console.log(`\nSıradaki adım: bu adresi süpürmek için scripts/sweepAccount.ts kullanın.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
