import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const SEPOLIA_RPC_URL = process.env.SEPOLIA_RPC_URL ?? "";
const DEPLOYER_PRIVATE_KEY = process.env.DEPLOYER_PRIVATE_KEY ?? "";
const ETHERSCAN_API_KEY = process.env.ETHERSCAN_API_KEY ?? "";

/**
 * Sepolia hesap listesi.
 *
 * Anahtar yoksa ya da .env.example'dan gelen "0x..." placeholder'ı hâlâ
 * duruyorsa boş dizi döneriz. Aksi halde Hardhat, config yüklenirken
 * anlaşılmaz bir "private key too short" hatasıyla durur ve preflight
 * script'i kullanıcıya düzgün bir yönerge verme şansı bulamaz.
 */
const isValidPrivateKey = (key: string) => /^0x[0-9a-fA-F]{64}$/.test(key);
const sepoliaAccounts = isValidPrivateKey(DEPLOYER_PRIVATE_KEY) ? [DEPLOYER_PRIVATE_KEY] : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.23",
    settings: {
      // EntryPoint v0.6, eth-infinitism reference repo'sunda bu ayarla derleniyor.
      // Yüksek runs değeri runtime gas'ı optimize eder (bytecode boyutunu değil).
      optimizer: {
        enabled: true,
        runs: 1_000_000,
      },
    },
  },
  networks: {
    hardhat: {
      // EntryPoint v0.6 derlendiğinde 24KB EIP-170 limitine çok yaklaşıyor.
      // Sadece local test ağında limiti kaldırıyoruz; Sepolia'da zaten
      // önceden deploy edilmiş resmi EntryPoint'i kullanıyoruz.
      allowUnlimitedContractSize: true,
    },
    sepolia: {
      url: SEPOLIA_RPC_URL,
      accounts: sepoliaAccounts,
      chainId: 11155111,
    },
  },
  etherscan: {
    apiKey: ETHERSCAN_API_KEY,
  },
  // Etherscan API anahtarı olmayanlar için anahtarsız alternatif doğrulama.
  // scripts/verify.ts, anahtar yoksa otomatik olarak buraya düşer.
  sourcify: {
    enabled: true,
  },
  typechain: {
    outDir: "typechain-types",
    target: "ethers-v6",
  },
};

export default config;
