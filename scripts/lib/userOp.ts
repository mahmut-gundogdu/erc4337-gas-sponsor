import { ethers } from "ethers";
import type { Signer, BytesLike, AddressLike } from "ethers";

/**
 * ERC-4337 EntryPoint v0.6 UserOperation yapısı.
 *
 * Bu, görev tanımındaki (Docs/task.md) şemanın birebir aynısıdır.
 * EntryPoint v0.7+ bunun yerine alanları sıkıştırılmış `PackedUserOperation`
 * kullanır — bu yüzden proje bilerek v0.6'ya sabitlenmiştir.
 */
export interface UserOperation {
  sender: string;
  nonce: bigint;
  initCode: BytesLike;
  callData: BytesLike;
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  paymasterAndData: BytesLike;
  signature: BytesLike;
}

/**
 * Varsayılan gas limitleri.
 *
 * `verificationGasLimit` bilerek geniş tutuldu: EntryPoint v0.6'da bu limit
 * ÜÇ ayrı adım için kullanılır — hesabın validateUserOp'u, paymaster'ın
 * validatePaymasterUserOp'u ve paymaster'ın postOp'u.
 *
 * Bu yüzden paymaster'lı bir operasyonda EntryPoint'in talep ettiği ön ödeme:
 *   (callGasLimit + verificationGasLimit * 3 + preVerificationGas) * maxFeePerGas
 */
export const DEFAULT_GAS_LIMITS = {
  callGasLimit: 200_000n,
  verificationGasLimit: 200_000n,
  preVerificationGas: 60_000n,
};

/** Sponsorun EntryPoint'te bulundurması gereken asgari depozitoyu hesaplar. */
export function requiredPrefund(op: {
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
  maxFeePerGas: bigint;
  paymasterAndData: BytesLike;
}): bigint {
  // Paymaster varsa verificationGasLimit 3 kez sayılır (bkz. EntryPoint v0.6 _getRequiredPrefund).
  const hasPaymaster = ethers.dataLength(op.paymasterAndData) > 0;
  const mul = hasPaymaster ? 3n : 1n;
  const totalGas = op.callGasLimit + op.verificationGasLimit * mul + op.preVerificationGas;
  return totalGas * op.maxFeePerGas;
}

/**
 * İmzasız bir UserOperation kurar.
 *
 * @param sender      İşlemi yapan SimpleAccount adresi (A).
 * @param nonce       EntryPoint.getNonce(sender, 0) ile alınır.
 * @param callData    SimpleAccount üzerinde çalıştırılacak çağrı.
 * @param paymaster   Gas'ı üstlenecek paymaster adresi. Yoksa hesap kendi öder.
 * @param fees        maxFeePerGas / maxPriorityFeePerGas.
 */
export function buildUserOp(params: {
  sender: string;
  nonce: bigint;
  callData: BytesLike;
  paymaster?: string;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  gasLimits?: Partial<typeof DEFAULT_GAS_LIMITS>;
}): UserOperation {
  const limits = { ...DEFAULT_GAS_LIMITS, ...params.gasLimits };

  return {
    sender: params.sender,
    nonce: params.nonce,
    // Hesap zaten deploy edilmiş durumda, o yüzden initCode boş.
    // (Görev tanımındaki örnek UserOperation da initCode: "0x" kullanıyor.)
    initCode: "0x",
    callData: params.callData,
    callGasLimit: limits.callGasLimit,
    verificationGasLimit: limits.verificationGasLimit,
    preVerificationGas: limits.preVerificationGas,
    maxFeePerGas: params.maxFeePerGas,
    maxPriorityFeePerGas: params.maxPriorityFeePerGas,
    // v0.6 düzeni: ilk 20 byte paymaster adresi, kalanı paymaster'a özel veri.
    // Bizim paymaster'ımız ek veri istemiyor, o yüzden sadece adres.
    paymasterAndData: params.paymaster ?? "0x",
    signature: "0x",
  };
}

/** `getUserOpHash` view fonksiyonuna sahip minimal EntryPoint arayüzü. */
export interface UserOpHasher {
  getUserOpHash(userOp: UserOperation): Promise<string>;
}

/**
 * UserOperation'ı hesabın sahibi (owner EOA) adına imzalar.
 *
 * Hash'i elle yeniden hesaplamak yerine EntryPoint'in `getUserOpHash`
 * fonksiyonunu çağırıyoruz — tek doğruluk kaynağı zincirin kendisi olsun,
 * kopya bir implementasyonun sapma riski olmasın diye.
 *
 * Hash, EIP-191 ("personal_sign") biçiminde imzalanır; SimpleAccount tarafında
 * `userOpHash.toEthSignedMessageHash().recover(signature)` ile doğrulanır.
 */
export async function signUserOp(
  userOp: UserOperation,
  owner: Signer,
  entryPoint: UserOpHasher
): Promise<UserOperation> {
  const userOpHash = await entryPoint.getUserOpHash(userOp);
  const signature = await owner.signMessage(ethers.getBytes(userOpHash));
  return { ...userOp, signature };
}

/**
 * SimpleAccount.execute(...) için calldata üretir.
 * Yani: "A cüzdanı, şu kontrata şu çağrıyı yap."
 */
export function encodeExecute(
  accountInterface: ethers.Interface,
  target: AddressLike,
  value: bigint,
  innerCallData: BytesLike
): string {
  return accountInterface.encodeFunctionData("execute", [target, value, innerCallData]);
}
