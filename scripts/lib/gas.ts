import { ethers } from "hardhat";
import type { BytesLike } from "ethers";
import { DEFAULT_GAS_LIMITS } from "./userOp";

/**
 * ============================================================================
 *  DİNAMİK GAS TAHMİNİ  (bonus: "Gas Limit Optimization")
 * ============================================================================
 *
 *  Sabit limitler (DEFAULT_GAS_LIMITS) her zaman çalışır ama pahalıdır:
 *  EntryPoint, işlem ÖNCESİNDE limitlerin tamamı kadar ön ödemeyi sponsorun
 *  depozitosundan bloke eder. Fazlası işlem sonunda iade edilir — ancak
 *  bloke edilen tutar, sponsorun aynı anda kaç işlem üstlenebileceğini
 *  belirler. Paymaster'lı operasyonlarda verificationGasLimit ÜÇ kez sayıldığı
 *  için şişik bir limit ön ödemeyi kat kat büyütür.
 *
 *  Burada üç limit de ölçülerek belirlenir:
 *
 *    callGasLimit         eth_estimateGas ile: EntryPoint'in hesabı çağırdığı
 *                         asıl iş (execute/executeBatch) ne kadar tutuyor?
 *    verificationGasLimit imza doğrulama sabit bir işlemdir; ölçülen taban
 *                         değere pay eklenir. initCode varsa hesabın deploy
 *                         maliyeti de ölçülüp eklenir.
 *    preVerificationGas   zincirin doğrulama dışında karşıladığı kısım:
 *                         calldata'nın byte maliyeti + sabit overhead.
 */

/** Tahminlerin üstüne eklenen güvenlik payı (%). Ağdaki dalgalanma için. */
const BUFFER_PERCENT = 25n;

/** Sadece imza doğrulaması (deploy yok) için ölçülmüş taban. */
const VERIFICATION_BASE = 80_000n;

/** EntryPoint'in operasyon başına sabit overhead'i (v0.6 referans değerleri). */
const PRE_VERIFICATION_FIXED = 21_000n + 21_000n;

const withBuffer = (value: bigint) => (value * (100n + BUFFER_PERCENT)) / 100n;

/**
 * calldata'nın zincire yazılma maliyeti: sıfır byte 4, sıfır olmayan 16 gas.
 * Bundler bu maliyeti işlemin kendisinde öder; preVerificationGas ile geri alır.
 */
function calldataGas(data: BytesLike): bigint {
  const bytes = ethers.getBytes(data);
  let gas = 0n;
  for (const byte of bytes) {
    gas += byte === 0 ? 4n : 16n;
  }
  return gas;
}

export interface EstimateParams {
  entryPoint: string;
  sender: string;
  callData: BytesLike;
  /** Hesap henüz deploy edilmemişse factory çağrısı; yoksa "0x". */
  initCode?: BytesLike;
}

export interface GasLimits {
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
}

/**
 * Bir UserOperation için gas limitlerini ölçerek belirler.
 *
 * Tahmin herhangi bir sebeple başarısız olursa (RPC eth_estimateGas'ı
 * desteklemiyor, hesap henüz yok vb.) sabit varsayılanlara döner — demo
 * hiçbir koşulda tahmin yüzünden durmaz.
 */
export async function estimateUserOpGas(params: EstimateParams): Promise<GasLimits> {
  const initCode = params.initCode ?? "0x";
  const hasInitCode = ethers.dataLength(initCode) > 0;

  let callGasLimit = DEFAULT_GAS_LIMITS.callGasLimit;
  try {
    // EntryPoint'in hesaba yapacağı çağrıyı birebir taklit ediyoruz:
    // from = EntryPoint olmalı, aksi halde execute() erişim kontrolüne takılır.
    const measured = await ethers.provider.estimateGas({
      from: params.entryPoint,
      to: params.sender,
      data: ethers.hexlify(params.callData),
    });
    callGasLimit = withBuffer(measured);
  } catch {
    // Hesap henüz deploy edilmemişse çağrı tahmin edilemez — varsayılan kalır.
  }

  let verificationGasLimit = withBuffer(VERIFICATION_BASE);
  if (hasInitCode) {
    // initCode = [factory adresi][createAccount çağrısı]
    const factory = ethers.dataSlice(initCode, 0, 20);
    const factoryCallData = ethers.dataSlice(initCode, 20);
    try {
      const deployCost = await ethers.provider.estimateGas({ to: factory, data: factoryCallData });
      verificationGasLimit = withBuffer(VERIFICATION_BASE + deployCost);
    } catch {
      verificationGasLimit = DEFAULT_GAS_LIMITS.verificationGasLimit * 2n;
    }
  }

  const preVerificationGas =
    PRE_VERIFICATION_FIXED + calldataGas(params.callData) + calldataGas(initCode) + 2_000n;

  return { callGasLimit, verificationGasLimit, preVerificationGas };
}

/** Ön ödeme karşılaştırması için okunabilir özet — demo çıktısında kullanılır. */
export function formatSavings(estimated: GasLimits, fallback: GasLimits = DEFAULT_GAS_LIMITS): string {
  const total = (l: GasLimits) => l.callGasLimit + l.verificationGasLimit * 3n + l.preVerificationGas;
  const before = total(fallback);
  const after = total(estimated);
  if (after >= before) return `sabit limitlerle aynı (${before} gas)`;
  const saved = ((before - after) * 100n) / before;
  return `${before} -> ${after} gas ön ödeme (%${saved} daha az bloke)`;
}
