import { ethers, network } from "hardhat";
import type { Signer } from "ethers";

/**
 * Tüm ağlarda aynı adreste bulunan resmi EntryPoint v0.6.
 * Sepolia dahil tüm büyük ağlarda bu adreste deploy edilmiştir.
 * Kaynak: eth-infinitism/account-abstraction v0.6.0 sürümü.
 */
export const OFFICIAL_ENTRYPOINT_V06 = "0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789";

export function isLocalNetwork(): boolean {
  return network.name === "hardhat" || network.name === "localhost";
}

/**
 * Senaryodaki dört rol.
 *
 *   deployer  — kontratları deploy eden ve token basan
 *   sponsorX  — paymaster'ın sahibi; EntryPoint'e depozito yatıran ("X cüzdanı")
 *   relayer   — UserOperation'ı zincire ileten ("postacı")
 *   ownerA    — SimpleAccount'un (A) sahibi; SADECE imzalar, hiç ETH'i yoktur
 *   walletB   — token'ı alan normal EOA
 */
export interface Roles {
  deployer: Signer;
  sponsorX: Signer;
  relayer: Signer;
  ownerA: Signer;
  walletB: string;
}

/**
 * Ağa göre rolleri çözer.
 *
 * Local'de Hardhat'in hazır hesapları bedava olduğu için her rol AYRI bir
 * cüzdandır — para akışı en net şekilde görünür.
 *
 * Sepolia'da ise gerçek test ETH'i gerektiği için deployer / sponsorX / relayer
 * tek bir fonlanmış anahtara bağlanır. Roller kodda ayrı kalmaya devam eder;
 * sadece aynı anahtarı paylaşırlar.
 *
 * ownerA her iki durumda da ayrıdır ve bakiyesi sıfırdır — kanıtın özü budur.
 */
export async function resolveRoles(): Promise<Roles> {
  if (isLocalNetwork()) {
    const [deployer, sponsorX, relayer, walletB] = await ethers.getSigners();
    // Sıfır bakiyeli cüzdan: A'nın gas ödemediğini tartışmasız gösterir.
    // .env'de anahtar verilmişse onu kullanırız; böylece kalıcı bir local node
    // üzerinde deploy/fund/demo adımları arasında A'nın kimliği sabit kalır.
    const ownerA = process.env.ACCOUNT_OWNER_PRIVATE_KEY
      ? new ethers.Wallet(process.env.ACCOUNT_OWNER_PRIVATE_KEY, ethers.provider)
      : ethers.Wallet.createRandom().connect(ethers.provider);
    const recipient = process.env.RECIPIENT_ADDRESS ?? (await walletB.getAddress());
    return { deployer, sponsorX, relayer, ownerA, walletB: recipient };
  }

  const signers = await ethers.getSigners();
  if (signers.length === 0) {
    throw new Error(
      `'${network.name}' ağı için hesap tanımlı değil. .env dosyasına DEPLOYER_PRIVATE_KEY ekleyin.`
    );
  }
  const funded = signers[0];

  const ownerKey = process.env.ACCOUNT_OWNER_PRIVATE_KEY;
  if (!ownerKey) {
    throw new Error(
      "ACCOUNT_OWNER_PRIVATE_KEY tanımlı değil.\n" +
        "Bu, A cüzdanının sahibi olan ve HİÇ ETH'i olmaması gereken anahtardır.\n" +
        "Yeni bir tane üretmek için: npm run wallet:new"
    );
  }
  const ownerA = new ethers.Wallet(ownerKey, ethers.provider);

  const walletB = process.env.RECIPIENT_ADDRESS ?? ethers.Wallet.createRandom().address;

  return {
    deployer: funded,
    // Sepolia'da tek cüzdan fonlamak yeterli olsun diye aynı anahtar.
    sponsorX: funded,
    relayer: funded,
    ownerA,
    walletB,
  };
}

/**
 * EntryPoint'i bulur ya da local'de deploy eder.
 *
 * Sepolia'da kendi EntryPoint'imizi deploy ETMİYORUZ; ekosistemle uyumlu
 * kalmak için resmi v0.6 adresini kullanıyoruz.
 */
export async function getOrDeployEntryPoint(deployer: Signer): Promise<string> {
  if (!isLocalNetwork()) {
    const code = await ethers.provider.getCode(OFFICIAL_ENTRYPOINT_V06);
    if (code === "0x") {
      throw new Error(
        `'${network.name}' ağında ${OFFICIAL_ENTRYPOINT_V06} adresinde EntryPoint bulunamadı.`
      );
    }
    return OFFICIAL_ENTRYPOINT_V06;
  }

  const entryPoint = await (await ethers.getContractFactory("EntryPoint", deployer)).deploy();
  await entryPoint.waitForDeployment();
  return entryPoint.getAddress();
}
