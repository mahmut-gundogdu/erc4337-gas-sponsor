import { ethers, network, run } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { loadDeployment, etherscanAddressUrl } from "./lib/deployments";

/**
 * ============================================================================
 *  KAYNAK KOD DOĞRULAMA (Etherscan / Sourcify)
 * ============================================================================
 *
 *  Görev, deploy edilen adreslerin "Etherscan link'leri ile verification"
 *  edilmesini istiyor. Doğrulama, zincirdeki bytecode'un bu repodaki Solidity
 *  kaynağından derlendiğini herkese açık biçimde kanıtlar — yani kontratın
 *  gerçekten burada yazan işi yaptığını.
 *
 *  Kullanım:
 *      ETHERSCAN_API_KEY=...  npm run verify:sepolia
 *
 *  API anahtarı yoksa Sourcify'a düşer (anahtar gerektirmez).
 *
 *  SimpleAccount hesapları (A dahil) BİLEREK atlanır: onlar EIP-1167 minimal
 *  proxy'dir; 45 byte'lık kodun kaynağı yoktur. Doğrulanması gereken, hepsinin
 *  delegatecall yaptığı `accountImplementation` kontratıdır. Etherscan proxy'yi
 *  kendisi tanıyıp implementation'ın ABI'sini gösterir.
 */

interface Target {
  name: string;
  address: string;
  /** artifacts içindeki tam kimlik: "contracts/X.sol:X" */
  identifier: string;
  constructorArguments: unknown[];
}

const SOURCIFY_SERVER = "https://sourcify.dev/server";

/** Kontrat, Sourcify'a göre zaten doğrulanmış mı? */
async function sourcifyStatus(chainId: number, address: string): Promise<string | null> {
  try {
    const response = await fetch(`${SOURCIFY_SERVER}/v2/contract/${chainId}/${address}`);
    const body = (await response.json()) as { match?: string | null };
    return body.match ?? null;
  } catch {
    return null;
  }
}

/**
 * Sourcify v2 API'sine doğrudan gönderim.
 *
 * hardhat-verify'ın (v2.1.3) Sourcify entegrasyonu API v1'i kullanıyor; v1 ise
 * kapatılma sürecinde ("brownout") olduğu için çalışmıyor. Bu yüzden standart
 * JSON input'u derleme çıktısından okuyup v2'ye kendimiz gönderiyoruz.
 */
async function verifyOnSourcify(chainId: number, target: Target): Promise<boolean> {
  const [sourceName, contractName] = target.identifier.split(":");
  const dbgPath = path.join(__dirname, "..", "artifacts", sourceName, `${contractName}.dbg.json`);
  if (!fs.existsSync(dbgPath)) {
    console.log(`      derleme çıktısı yok: ${dbgPath} (önce: npm run compile)`);
    return false;
  }

  const dbg = JSON.parse(fs.readFileSync(dbgPath, "utf8")) as { buildInfo: string };
  const buildInfo = JSON.parse(
    fs.readFileSync(path.resolve(path.dirname(dbgPath), dbg.buildInfo), "utf8")
  ) as { input: unknown; solcLongVersion: string };

  const submit = await fetch(`${SOURCIFY_SERVER}/v2/verify/${chainId}/${target.address}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      stdJsonInput: buildInfo.input,
      compilerVersion: buildInfo.solcLongVersion,
      contractIdentifier: target.identifier,
    }),
  });

  const submitted = (await submit.json()) as { verificationId?: string; customCode?: string; message?: string };
  if (submitted.customCode === "already_verified") return true;
  if (!submitted.verificationId) {
    console.log(`      Sourcify: ${submitted.message ?? submit.status}`);
    return false;
  }

  // İş kuyruğa alınır; sonucu sormak gerekir.
  for (let attempt = 0; attempt < 30; attempt++) {
    const job = (await (await fetch(`${SOURCIFY_SERVER}/v2/verify/${submitted.verificationId}`)).json()) as {
      isJobCompleted?: boolean;
      contract?: { match?: string | null };
      error?: { message?: string };
    };
    if (job.isJobCompleted) {
      if (job.contract?.match) return true;
      console.log(`      Sourcify: ${job.error?.message ?? "eşleşme bulunamadı"}`);
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  console.log("      Sourcify: sonuç zaman aşımına uğradı");
  return false;
}

/**
 * Önce Etherscan'i dener (API anahtarı varsa daha güvenilir), olmazsa
 * Sourcify'a düşer. Zaten doğrulanmış kontratlar başarı sayılır — script'in
 * tekrar tekrar çalıştırılabilir olması için.
 */
async function verifyOne(chainId: number, target: Target): Promise<boolean> {
  const label = `${target.name.padEnd(22)} ${target.address}`;

  try {
    await run("verify:verify", {
      address: target.address,
      constructorArguments: target.constructorArguments,
      contract: target.identifier,
    });
    console.log(`  ✓ ${label}  (Etherscan)`);
    return true;
  } catch (error: any) {
    const message = String(error?.message ?? error);
    if (/already verified|already been verified/i.test(message)) {
      console.log(`  ✓ ${label}  (Etherscan — zaten doğrulanmış)`);
      return true;
    }
    console.log(`  … ${label}\n      Etherscan: ${message.split("\n")[0]}`);
  }

  if (await sourcifyStatus(chainId, target.address)) {
    console.log(`  ✓ ${label}  (Sourcify — zaten doğrulanmış)`);
    return true;
  }
  if (await verifyOnSourcify(chainId, target)) {
    console.log(`  ✓ ${label}  (Sourcify)`);
    return true;
  }

  console.log(`  ✗ ${label}`);
  return false;
}

async function main() {
  const deployment = loadDeployment();
  if (!deployment) {
    throw new Error(`deployments/${network.name}.json bulunamadı. Önce: npm run deploy:sepolia`);
  }

  if (!process.env.ETHERSCAN_API_KEY) {
    console.log(
      "\nETHERSCAN_API_KEY tanımlı değil. Doğrulama yine denenir; başarısız olursa\n" +
        "Sourcify'a düşülür. Anahtar almak için: etherscan.io/myapikey"
    );
  }

  if (!deployment.accountFactory) {
    throw new Error("Deployment kaydında accountFactory yok. Yeniden deploy edin: npm run deploy:sepolia");
  }

  const factory = await ethers.getContractAt("SimpleAccountFactory", deployment.accountFactory);
  const implementation = await factory.accountImplementation();

  const targets: Target[] = [
    {
      name: "TestToken",
      address: deployment.testToken,
      identifier: "contracts/TestToken.sol:TestToken",
      constructorArguments: [],
    },
    {
      name: "SimpleAccountFactory",
      address: deployment.accountFactory,
      identifier: "contracts/SimpleAccountFactory.sol:SimpleAccountFactory",
      constructorArguments: [deployment.entryPoint],
    },
    // Factory'nin constructor'ında yaratılır; tüm hesap proxy'lerinin mantığı budur.
    {
      name: "SimpleAccount (impl)",
      address: implementation,
      identifier: "contracts/SimpleAccount.sol:SimpleAccount",
      constructorArguments: [deployment.entryPoint],
    },
    {
      name: "PaymasterContract",
      address: deployment.paymaster,
      identifier: "contracts/PaymasterContract.sol:PaymasterContract",
      constructorArguments: [deployment.entryPoint],
    },
  ];

  console.log(`\nAğ: ${network.name} — ${targets.length} kontrat doğrulanacak\n`);

  let failed = 0;
  for (const target of targets) {
    const ok = await verifyOne(deployment.chainId, target);
    if (!ok) failed += 1;
  }

  console.log(`\nEtherscan bağlantıları:`);
  for (const target of targets) {
    const url = etherscanAddressUrl(deployment.chainId, target.address);
    console.log(`  ${target.name.padEnd(22)} ${url ?? target.address}`);
  }
  console.log(
    `\n  SimpleAccount A (proxy)  ${
      etherscanAddressUrl(deployment.chainId, deployment.simpleAccountA) ?? deployment.simpleAccountA
    }` + `\n  (EIP-1167 minimal proxy — kaynağı yukarıdaki implementation'dır.)\n`
  );

  if (failed > 0) {
    throw new Error(`${failed} kontrat doğrulanamadı.`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
