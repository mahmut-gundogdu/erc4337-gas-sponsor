import express from "express";
import cors from "cors";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
import { ethers } from "ethers";

dotenv.config({ path: path.join(__dirname, "..", ".env") });

/**
 * ============================================================================
 *  RELAYER SUNUCUSU
 * ============================================================================
 *
 *  Gerçek ERC-4337 mimarisinde bu rolü bir "bundler" servisi üstlenir
 *  (Pimlico, Alchemy vb.). Biz o servisin SADECE son adımını taklit ediyoruz:
 *  imzalı bir UserOperation'ı alıp EntryPoint.handleOps() ile zincire göndermek.
 *
 *  NEDEN AYRI BİR SUNUCU:
 *  Bu işlemi gönderebilmek için gerçek ETH'i olan bir cüzdanın private key'i
 *  gerekir. O anahtar TARAYICIYA ASLA KONULMAMALI — JavaScript paketine
 *  gömülen bir anahtar herkes tarafından okunabilir. Bu yüzden anahtar burada,
 *  sunucu tarafında kalır; tarayıcı sadece imzalı (ve zaten herkese açık olan)
 *  UserOperation'ı gönderir.
 *
 *  Frontend'in gördüğü tek şey: POST /relay -> { txHash }
 */

const PORT = Number(process.env.RELAYER_PORT ?? 3001);
const RPC_URL = process.env.SEPOLIA_RPC_URL;
const RELAYER_KEY = process.env.DEPLOYER_PRIVATE_KEY;

/**
 * Demo kolaylığı: sponsorluk listesinde olmayan bir hesap gelirse relayer
 * onu otomatik olarak listeye ekler.
 *
 * DİKKAT — bu bir DEMO ayarıdır. Gerçek bir üründe böyle yapılmaz: herkesin
 * hesabını otomatik sponsorlamak, sponsorun depozitosunu isteyen herkese açar.
 * Gerçek sistemde burada KYC/limit/uygulama kontrolü yapılır (bkz. README,
 * "VerifyingPaymaster" bölümü). AUTO_WHITELIST=false ile kapatılabilir.
 */
const AUTO_WHITELIST = (process.env.AUTO_WHITELIST ?? "true") !== "false";

function loadDeployment() {
  const file = path.join(__dirname, "..", "deployments", "sepolia.json");
  if (!fs.existsSync(file)) {
    throw new Error("deployments/sepolia.json bulunamadı. Önce: npm run deploy:sepolia");
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

const ENTRYPOINT_ABI = [
  "function handleOps((address sender,uint256 nonce,bytes initCode,bytes callData,uint256 callGasLimit,uint256 verificationGasLimit,uint256 preVerificationGas,uint256 maxFeePerGas,uint256 maxPriorityFeePerGas,bytes paymasterAndData,bytes signature)[] ops, address beneficiary)",
  "function balanceOf(address account) view returns (uint256)",
];

const PAYMASTER_ABI = [
  "function sponsoredAccounts(address) view returns (bool)",
  "function setSponsoredAccount(address account, bool allowed)",
];

const TOKEN_ABI = [
  "function mint(address to, uint256 amount)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
];

/**
 * Arayüzdeki "token bas" düğmesi için üst sınır.
 *
 * DEMO MUSLUĞU (faucet): TestToken.mint sadece kontrat sahibinin çağırabildiği
 * bir fonksiyon ve o sahip bu relayer'ın anahtarı. Yani bu uç nokta, isteyene
 * test tokeni dağıtan bir musluk. Testnet'te zararsız ama gerçek bir üründe
 * böyle bir uç nokta OLMAZ — token basma yetkisi asla dışarı açılmaz.
 */
const MAX_MINT_TOKENS = Number(process.env.MAX_MINT_TOKENS ?? 1000);

async function main() {
  if (!RPC_URL) throw new Error(".env içinde SEPOLIA_RPC_URL tanımlı değil.");
  if (!RELAYER_KEY || !/^0x[0-9a-fA-F]{64}$/.test(RELAYER_KEY)) {
    throw new Error(".env içinde DEPLOYER_PRIVATE_KEY geçerli bir private key olmalı.");
  }

  const deployment = loadDeployment();
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const relayer = new ethers.Wallet(RELAYER_KEY, provider);
  const entryPoint = new ethers.Contract(deployment.entryPoint, ENTRYPOINT_ABI, relayer);
  const paymaster = new ethers.Contract(deployment.paymaster, PAYMASTER_ABI, relayer);
  const token = new ethers.Contract(deployment.testToken, TOKEN_ABI, relayer);

  const app = express();
  app.use(cors());
  app.use(express.json());

  /** Frontend'in kontrat adreslerini ve relayer durumunu öğrendiği uç nokta. */
  app.get("/config", async (_req, res) => {
    try {
      const [relayerBalance, paymasterDeposit] = await Promise.all([
        provider.getBalance(relayer.address),
        entryPoint.balanceOf(deployment.paymaster),
      ]);
      res.json({
        chainId: deployment.chainId,
        entryPoint: deployment.entryPoint,
        testToken: deployment.testToken,
        accountFactory: deployment.accountFactory,
        paymaster: deployment.paymaster,
        relayerAddress: relayer.address,
        relayerBalance: relayerBalance.toString(),
        paymasterDeposit: paymasterDeposit.toString(),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  /**
   * DEMO MUSLUĞU — verilen adrese test tokeni basar.
   *
   * Arayüzdeki "Token bas" düğmesi buraya gelir. Basma yetkisi kontrat
   * sahibinde (bu relayer'ın anahtarı) olduğu için tarayıcı bunu tek başına
   * yapamaz; istek sunucudan geçmek zorunda.
   *
   * Gerçek bir üründe böyle bir uç nokta bulunmaz — burada sadece demoyu
   * terminale gitmeden çalıştırabilmek için var.
   */
  app.post("/mint", async (req, res) => {
    try {
      const { to, amount } = req.body ?? {};
      if (!to || !ethers.isAddress(to)) {
        return res.status(400).json({ error: "Geçerli bir 'to' adresi gerekli." });
      }
      const requested = Number(amount);
      if (!Number.isFinite(requested) || requested <= 0) {
        return res.status(400).json({ error: "'amount' sıfırdan büyük olmalı." });
      }
      if (requested > MAX_MINT_TOKENS) {
        return res.status(400).json({ error: `Tek seferde en fazla ${MAX_MINT_TOKENS} token basılabilir.` });
      }

      const decimals = await token.decimals();
      const value = ethers.parseUnits(String(requested), decimals);

      console.log(`[mint] ${requested} token -> ${to}`);
      const tx = await token.mint(to, value);
      const receipt = await tx.wait();
      const balance = await token.balanceOf(to);
      console.log(`[mint] tamam: ${receipt.hash}`);

      res.json({ txHash: receipt.hash, balance: balance.toString() });
    } catch (err: any) {
      const reason = err?.shortMessage ?? err?.reason ?? err?.message ?? "bilinmeyen hata";
      console.error(`[mint] HATA: ${reason}`);
      res.status(500).json({ error: reason });
    }
  });

  /**
   * İmzalı bir UserOperation'ı alır ve zincire gönderir.
   *
   * Güvenlik kontrolü: yalnızca BİZİM paymaster'ımızı kullanan operasyonlar
   * kabul edilir. Bu olmadan herkes bu relayer'ı kendi keyfi işlemlerini
   * göndertmek (ve relayer'ın ETH'ini harcatmak) için kullanabilirdi.
   */
  app.post("/relay", async (req, res) => {
    try {
      const op = req.body?.userOp;
      if (!op) return res.status(400).json({ error: "userOp alanı eksik." });

      const paymasterInOp = ethers.dataSlice(op.paymasterAndData ?? "0x", 0, 20).toLowerCase();
      if (paymasterInOp !== deployment.paymaster.toLowerCase()) {
        return res.status(403).json({
          error: "Bu relayer sadece kendi paymaster'ını kullanan operasyonları iletir.",
        });
      }

      // Hesap sponsorluk listesinde değilse (demo kolaylığı) ekle.
      if (AUTO_WHITELIST) {
        const sponsored = await paymaster.sponsoredAccounts(op.sender);
        if (!sponsored) {
          console.log(`[relay] ${op.sender} sponsorluk listesinde değil, ekleniyor...`);
          const wlTx = await paymaster.setSponsoredAccount(op.sender, true);
          await wlTx.wait();
          console.log(`[relay] whitelist tamam: ${wlTx.hash}`);
        }
      }

      console.log(`[relay] handleOps gönderiliyor — sender: ${op.sender}`);
      const tx = await entryPoint.handleOps([op], relayer.address);
      const receipt = await tx.wait();
      console.log(`[relay] başarılı: ${receipt.hash}`);

      res.json({ txHash: receipt.hash, status: receipt.status });
    } catch (err: any) {
      const reason = err?.shortMessage ?? err?.reason ?? err?.message ?? "bilinmeyen hata";
      console.error(`[relay] HATA: ${reason}`);
      res.status(500).json({ error: reason });
    }
  });

  app.listen(PORT, () => {
    console.log(`\nRelayer çalışıyor: http://localhost:${PORT}`);
    console.log(`  Relayer adresi:  ${relayer.address}`);
    console.log(`  EntryPoint:      ${deployment.entryPoint}`);
    console.log(`  Paymaster:       ${deployment.paymaster}`);
    console.log(`  Otomatik whitelist: ${AUTO_WHITELIST ? "AÇIK (demo modu)" : "kapalı"}`);
    console.log(`\nFrontend'i başlatmak için ayrı bir terminalde: npm run frontend\n`);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
