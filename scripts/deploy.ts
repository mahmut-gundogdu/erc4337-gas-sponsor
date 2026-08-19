import { ethers, network } from "hardhat";
import { resolveRoles, getOrDeployEntryPoint, isLocalNetwork } from "./lib/roles";
import { saveDeployment, etherscanAddressUrl } from "./lib/deployments";

/**
 * Kontratları deploy eder ve adresleri deployments/<ağ>.json dosyasına yazar.
 *
 * Deploy edilenler:
 *   TestToken         — transfer edilecek ERC-20
 *   SimpleAccount (A) — ERC-4337 akıllı kontrat cüzdanı
 *   PaymasterContract — gas'ı üstlenen sponsor kontratı
 *
 * EntryPoint deploy EDİLMEZ: Sepolia'da resmi v0.6 adresi kullanılır,
 * local'de ise test kolaylığı için geçici olarak deploy edilir.
 */
async function main() {
  const roles = await resolveRoles();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);

  const deployerAddress = await roles.deployer.getAddress();
  const sponsorAddress = await roles.sponsorX.getAddress();
  const ownerAAddress = await roles.ownerA.getAddress();

  console.log(`\nAğ: ${network.name} (chainId ${chainId})`);
  console.log(`Deployer:        ${deployerAddress}`);
  console.log(`Sponsor (X):     ${sponsorAddress}`);
  console.log(`A'nın sahibi:    ${ownerAAddress}  <- bu cüzdanın ETH'i olmayacak`);
  console.log(`Alıcı (B):       ${roles.walletB}\n`);

  const entryPointAddress = await getOrDeployEntryPoint(roles.deployer);
  console.log(
    `EntryPoint v0.6: ${entryPointAddress}` + (isLocalNetwork() ? "  (local'de deploy edildi)" : "  (resmi adres)")
  );

  const token = await (await ethers.getContractFactory("TestToken", roles.deployer)).deploy();
  await token.waitForDeployment();
  console.log(`TestToken:       ${await token.getAddress()}`);

  // SimpleAccountFactory: implementation'ı (mantık kontratını) bir kez deploy
  // eder. Gerçek hesaplar (A dahil) HİÇBİR ZAMAN doğrudan deploy edilmez —
  // hepsi bu factory üzerinden 45 byte'lık bir proxy (Clones.sol/EIP-1167)
  // olarak yaratılır. Bkz. contracts/SimpleAccountFactory.sol.
  const factory = await (
    await ethers.getContractFactory("SimpleAccountFactory", roles.deployer)
  ).deploy(entryPointAddress);
  await factory.waitForDeployment();
  console.log(`AccountFactory:  ${await factory.getAddress()}`);

  // salt=0: bu script'te tek bir A hesabı yeterli. Aynı owner ile farklı bir
  // salt vermek, aynı kişi için EK bir hesap adresi üretir.
  const ACCOUNT_SALT = 0n;
  const accountAAddress = await factory.computeAccountAddress(ownerAAddress, ACCOUNT_SALT);
  await (await factory.createAccount(ownerAAddress, ACCOUNT_SALT)).wait();
  const accountA = await ethers.getContractAt("SimpleAccount", accountAAddress);
  console.log(`SimpleAccount A: ${accountAAddress}`);

  // Paymaster'ı sponsor X deploy eder, böylece sahibi (owner) doğrudan X olur.
  const paymaster = await (
    await ethers.getContractFactory("PaymasterContract", roles.sponsorX)
  ).deploy(entryPointAddress);
  await paymaster.waitForDeployment();
  console.log(`Paymaster:       ${await paymaster.getAddress()}`);

  // Sponsorluk politikası: yalnızca A'nın hesabı bu paymaster'ı kullanabilir.
  // Bu satır olmadan herkes X'in depozitosunu harcayabilirdi.
  const tx = await paymaster.connect(roles.sponsorX).setSponsoredAccount(await accountA.getAddress(), true);
  await tx.wait();
  console.log(`\nSponsorluk izni verildi: SimpleAccount A -> Paymaster`);

  const file = saveDeployment({
    network: network.name,
    chainId,
    entryPoint: entryPointAddress,
    testToken: await token.getAddress(),
    accountFactory: await factory.getAddress(),
    accountImplementation: await factory.accountImplementation(),
    simpleAccountA: await accountA.getAddress(),
    paymaster: await paymaster.getAddress(),
    accountOwnerA: ownerAAddress,
    sponsorX: sponsorAddress,
    recipientB: roles.walletB,
    deployedAt: new Date().toISOString(),
  });
  console.log(`Adresler kaydedildi: ${file}`);

  const explorer = etherscanAddressUrl(chainId, await paymaster.getAddress());
  if (explorer) {
    console.log(`\nEtherscan:`);
    console.log(`  TestToken:       ${etherscanAddressUrl(chainId, await token.getAddress())}`);
    console.log(`  SimpleAccount A: ${etherscanAddressUrl(chainId, await accountA.getAddress())}`);
    console.log(`  Paymaster:       ${explorer}`);
    console.log(`\nSıradaki adım: npm run fund:sepolia`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
