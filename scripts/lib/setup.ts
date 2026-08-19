import { ethers, network } from "hardhat";
import { getOrDeployEntryPoint, type Roles } from "./roles";
import { loadDeployment, saveDeployment, type DeploymentRecord } from "./deployments";

/**
 * Demo script'lerinin ortak kurulum adımı.
 *
 * `demonstrateMetaTx.ts` ve `demonstrateBatch.ts` aynı zincir kurulumunu
 * kullanır; tek kopya burada durur.
 */

const LOCAL_SPONSOR_DEPOSIT = ethers.parseEther("1");
const LOCAL_MINT_TOKENS = "1000";

/** Demo çıktılarındaki bölüm başlığı. */
export function heading(title: string) {
  console.log(`\n${"─".repeat(72)}\n  ${title}\n${"─".repeat(72)}`);
}

/**
 * Hesapları hazırla, kontratları deploy et, sponsoru fonla.
 *
 * Kayıtlı bir deployment varsa ve o adreslerde hâlâ kod duruyorsa yeniden
 * kullanılır — Sepolia'da her demoda yeniden deploy edip testnet ETH'i
 * harcamamak için. Kod yoksa (örneğin `hardhat` ağı her çalıştırmada sıfırlanır)
 * baştan kurulum yapılır. Böylece ağ türüne göre özel durum yazmaya gerek kalmaz.
 */
export async function ensureDeployment(roles: Roles): Promise<DeploymentRecord> {
  const existing = loadDeployment();
  if (existing && (await ethers.provider.getCode(existing.simpleAccountA)) !== "0x") {
    console.log(`Mevcut deployment kullanılıyor: deployments/${network.name}.json`);
    return existing;
  }

  heading("KURULUM: hesaplar, kontratlar, sponsor fonlaması");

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
    accountImplementation: await factory.accountImplementation(),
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

