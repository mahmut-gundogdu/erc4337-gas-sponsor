import { ethers, network } from "hardhat";
import { OFFICIAL_ENTRYPOINT_V06, isLocalNetwork } from "./lib/roles";

/**
 * Sepolia'ya çıkmadan önceki kontrol listesi.
 *
 * Amaç: gerçek test ETH'i harcamadan önce eksik bir ayar yüzünden yarı yolda
 * kalmamak. Her kontrolü tek tek raporlar ve eksikleri nasıl gidereceğinizi söyler.
 */

const checks: { label: string; ok: boolean; detail: string; fix?: string }[] = [];

function record(label: string, ok: boolean, detail: string, fix?: string) {
  checks.push({ label, ok, detail, fix });
}

async function main() {
  console.log(`\nÖn uçuş kontrolü — ağ: ${network.name}\n`);

  if (isLocalNetwork()) {
    console.log("Bu kontrol Sepolia içindir. Çalıştırma:");
    console.log("  npx hardhat run scripts/preflight.ts --network sepolia\n");
    return;
  }

  // 1. RPC erişilebilir mi?
  let chainId = 0;
  try {
    chainId = Number((await ethers.provider.getNetwork()).chainId);
    record("RPC bağlantısı", true, `chainId ${chainId}`);
  } catch (e) {
    record("RPC bağlantısı", false, "bağlanılamadı", ".env içindeki SEPOLIA_RPC_URL değerini kontrol edin");
    report();
    return;
  }

  record("Doğru ağ", chainId === 11155111, chainId === 11155111 ? "Sepolia" : `beklenmeyen chainId ${chainId}`);

  // 2. Deployer anahtarı tanımlı mı ve fonlanmış mı?
  const signers = await ethers.getSigners();
  if (signers.length === 0) {
    record("Deployer anahtarı", false, "tanımlı değil", ".env dosyasına DEPLOYER_PRIVATE_KEY ekleyin");
    report();
    return;
  }

  const deployer = signers[0];
  const deployerAddress = await deployer.getAddress();
  const deployerBalance = await ethers.provider.getBalance(deployerAddress);

  record("Deployer anahtarı", true, deployerAddress);

  // Gerekli bakiyeyi sabit bir sayı yerine güncel gas fiyatından hesapla.
  // Üç kontrat deploy + kurulum çağrıları + handleOps kabaca 4.5M gas tutuyor.
  const ESTIMATED_GAS = 4_500_000n;
  const feeData = await ethers.provider.getFeeData();
  const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice ?? ethers.parseUnits("5", "gwei");
  const depositEth = ethers.parseEther(process.env.SPONSOR_DEPOSIT_ETH ?? "0.02");
  // Gas fiyatı dalgalanabildiği için %50 pay bırakıyoruz.
  const needed = (ESTIMATED_GAS * gasPrice * 3n) / 2n + depositEth;

  record(
    "Deployer bakiyesi",
    deployerBalance >= needed,
    `${ethers.formatEther(deployerBalance)} ETH  (gereken ≈ ${Number(ethers.formatEther(needed)).toFixed(4)} ETH` +
      ` — gas ${Number(ethers.formatUnits(gasPrice, "gwei")).toFixed(2)} gwei + ${ethers.formatEther(depositEth)} ETH depozito)`,
    `Ücretsiz test ETH alın (adres: ${deployerAddress}):\n` +
      `        https://cloud.google.com/application/web3/faucet/ethereum/sepolia  (Google hesabı, günde 0.05 ETH)\n` +
      `        https://sepolia-faucet.pk910.de/  (hesap gerekmez, tarayıcıda madencilik)`
  );

  // 3. A'nın sahibi tanımlı mı — ve gerçekten boş mu?
  const ownerKey = process.env.ACCOUNT_OWNER_PRIVATE_KEY;
  if (!ownerKey || ownerKey === "0x...") {
    record("A'nın sahibi anahtarı", false, "tanımlı değil", "npm run wallet:new çalıştırıp .env dosyasına ekleyin");
  } else {
    const ownerA = new ethers.Wallet(ownerKey, ethers.provider);
    const ownerBalance = await ethers.provider.getBalance(ownerA.address);
    record("A'nın sahibi anahtarı", true, ownerA.address);

    // Bu cüzdanın BOŞ olması demonun kanıtıdır. Doluysa uyarıyoruz.
    record(
      "A'nın sahibi boş",
      ownerBalance === 0n,
      ownerBalance === 0n
        ? "0 ETH — kanıt için doğru"
        : `${ethers.formatEther(ownerBalance)} ETH — bu cüzdan BOŞ olmalıydı`,
      ownerBalance === 0n ? undefined : "Bu cüzdana ETH göndermeyin; boş kalması gas'ı sponsorun ödediğini kanıtlar"
    );

    record(
      "Deployer ile A'nın sahibi farklı",
      ownerA.address.toLowerCase() !== deployerAddress.toLowerCase(),
      ownerA.address.toLowerCase() !== deployerAddress.toLowerCase() ? "farklı cüzdanlar" : "AYNI cüzdan — kanıt geçersiz olur",
      "ACCOUNT_OWNER_PRIVATE_KEY, DEPLOYER_PRIVATE_KEY'den farklı olmalı"
    );
  }

  // 4. Resmi EntryPoint bu ağda gerçekten duruyor mu?
  const code = await ethers.provider.getCode(OFFICIAL_ENTRYPOINT_V06);
  record(
    "EntryPoint v0.6",
    code !== "0x",
    code !== "0x" ? `${OFFICIAL_ENTRYPOINT_V06} adresinde mevcut` : "bulunamadı"
  );

  // 5. Etherscan doğrulaması (zorunlu değil)
  const hasEtherscan = Boolean(process.env.ETHERSCAN_API_KEY);
  record(
    "Etherscan API anahtarı",
    hasEtherscan,
    hasEtherscan ? "tanımlı" : "tanımlı değil (isteğe bağlı — sadece kontrat doğrulaması için gerekir)"
  );

  report();
}

function report() {
  console.log("");
  let blocking = 0;
  for (const c of checks) {
    const isOptional = c.label === "Etherscan API anahtarı";
    const mark = c.ok ? "✓" : isOptional ? "○" : "✗";
    console.log(`  ${mark} ${c.label.padEnd(30)} ${c.detail}`);
    if (!c.ok && c.fix) console.log(`      → ${c.fix}`);
    if (!c.ok && !isOptional) blocking++;
  }

  console.log("");
  if (blocking === 0) {
    console.log("  Her şey hazır. Sıradaki adım:\n");
    console.log("    npm run deploy:sepolia\n");
  } else {
    console.log(`  ${blocking} eksik var. Yukarıdaki yönergeleri uygulayıp tekrar çalıştırın.\n`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
