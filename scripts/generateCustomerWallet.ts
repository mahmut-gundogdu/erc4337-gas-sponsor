import { ethers, network } from "hardhat";
import { loadDeployment } from "./lib/deployments";

/**
 * Yeni bir "müşteri" için owner anahtarı üretir ve SimpleAccount adresini
 * ÖNCEDEN, deploy etmeden hesaplar (counterfactual).
 *
 * Bu script hiçbir zincir işlemi yapmaz — tamamen ücretsizdir. Sadece
 * factory.computeAccountAddress() bir view çağrısıdır.
 *
 * SALT ortam değişkeniyle aynı owner için birden fazla hesap üretebilirsiniz
 * (varsayılan 0).
 */
const SALT = BigInt(process.env.SALT ?? "0");

async function main() {
  const deployment = loadDeployment();
  if (!deployment?.accountFactory) {
    throw new Error(
      `'${network.name}' ağı için factory kaydı bulunamadı.\n` +
        `Önce şunu çalıştırın: npx hardhat run scripts/deploy.ts --network ${network.name}`
    );
  }

  const factory = await ethers.getContractAt("SimpleAccountFactory", deployment.accountFactory);

  // Owner: yeni müşterinin imzalama anahtarı. Bu, hiçbir zaman ETH tutmayacak.
  const owner = ethers.Wallet.createRandom();

  const predictedAddress = await factory.computeAccountAddress(owner.address, SALT);
  const code = await ethers.provider.getCode(predictedAddress);

  console.log(`\nYeni müşteri cüzdanı üretildi (${network.name}):\n`);
  console.log(`  Owner private key: ${owner.privateKey}`);
  console.log(`  Owner adresi:      ${owner.address}`);
  console.log(`  Salt:              ${SALT}`);
  console.log(`\n  SimpleAccount adresi (deploy edilmeden hesaplandı):`);
  console.log(`    ${predictedAddress}`);
  console.log(`\n  Bu adreste şu an kod var mı?: ${code === "0x" ? "HAYIR — henüz deploy edilmedi" : "EVET"}`);
  console.log(`\nBu adresi müşteriye "buraya token gönder" diye verebilirsiniz.`);
  console.log(`Private key'i güvenli saklayın — sonraki adımlarda (süpürme) gerekecek.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
