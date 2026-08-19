import * as fs from "fs";
import * as path from "path";
import { network } from "hardhat";

export interface DeploymentRecord {
  network: string;
  chainId: number;
  entryPoint: string;
  testToken: string;
  /** Opsiyonel: eski (factory'siz) deployment kayıtlarında bulunmaz. */
  accountFactory?: string;
  /** Factory'nin constructor'ında yarattığı mantık kontratı — doğrulanan kaynak budur. */
  accountImplementation?: string;
  simpleAccountA: string;
  paymaster: string;
  accountOwnerA: string;
  sponsorX: string;
  recipientB: string;
  deployedAt: string;
}

const DEPLOYMENTS_DIR = path.join(__dirname, "..", "..", "deployments");

function deploymentPath(networkName: string = network.name): string {
  return path.join(DEPLOYMENTS_DIR, `${networkName}.json`);
}

export function saveDeployment(record: DeploymentRecord): string {
  fs.mkdirSync(DEPLOYMENTS_DIR, { recursive: true });
  const file = deploymentPath(record.network);
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
  return file;
}

export function loadDeployment(networkName: string = network.name): DeploymentRecord | null {
  const file = deploymentPath(networkName);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8")) as DeploymentRecord;
}

/** Etherscan bağlantıları — README ve demo çıktısı için. */
export function etherscanAddressUrl(chainId: number, address: string): string | null {
  if (chainId !== 11155111) return null;
  return `https://sepolia.etherscan.io/address/${address}`;
}

export function etherscanTxUrl(chainId: number, txHash: string): string | null {
  if (chainId !== 11155111) return null;
  return `https://sepolia.etherscan.io/tx/${txHash}`;
}
