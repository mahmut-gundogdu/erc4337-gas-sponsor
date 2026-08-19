import { ethers } from "ethers";

/**
 * Kontrat arayüzleri — "human readable ABI" biçiminde.
 *
 * Derlenmiş artifact JSON'larını (yüzlerce KB) frontend'e taşımak yerine,
 * sadece kullandığımız fonksiyonları elle yazıyoruz. ethers bu biçimi
 * doğrudan anlıyor.
 */

export const FACTORY_ABI = [
  "function computeAccountAddress(address owner, uint256 salt) view returns (address)",
  "function createAccount(address owner, uint256 salt) returns (address)",
];

export const SIMPLE_ACCOUNT_ABI = [
  "function execute(address dest, uint256 value, bytes func)",
  "function owner() view returns (address)",
];

export const TOKEN_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function transfer(address to, uint256 amount) returns (bool)",
];

export const ENTRYPOINT_ABI = [
  "function getNonce(address sender, uint192 key) view returns (uint256)",
  "function getUserOpHash((address sender,uint256 nonce,bytes initCode,bytes callData,uint256 callGasLimit,uint256 verificationGasLimit,uint256 preVerificationGas,uint256 maxFeePerGas,uint256 maxPriorityFeePerGas,bytes paymasterAndData,bytes signature) userOp) view returns (bytes32)",
  "function balanceOf(address account) view returns (uint256)",
];

export interface RelayerConfig {
  chainId: number;
  entryPoint: string;
  testToken: string;
  accountFactory: string;
  paymaster: string;
  relayerAddress: string;
  relayerBalance: string;
  paymasterDeposit: string;
}

export const SEPOLIA_CHAIN_ID = 11155111;

/** Hesap adresi için kullanılan salt. Tek hesap yeterli olduğu için sabit. */
export const ACCOUNT_SALT = 0n;

export const factoryContract = (address: string, runner: ethers.ContractRunner) =>
  new ethers.Contract(address, FACTORY_ABI, runner);

export const tokenContract = (address: string, runner: ethers.ContractRunner) =>
  new ethers.Contract(address, TOKEN_ABI, runner);

export const entryPointContract = (address: string, runner: ethers.ContractRunner) =>
  new ethers.Contract(address, ENTRYPOINT_ABI, runner);

export const simpleAccountInterface = new ethers.Interface(SIMPLE_ACCOUNT_ABI);

export const etherscanTx = (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`;
export const etherscanAddress = (addr: string) => `https://sepolia.etherscan.io/address/${addr}`;

export function shortAddress(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}
