import { ethers } from "ethers";
import { entryPointContract, simpleAccountInterface, ACCOUNT_SALT, FACTORY_ABI } from "./contracts";

/**
 * ERC-4337 EntryPoint v0.6 UserOperation.
 *
 * scripts/lib/userOp.ts ile aynı yapı — orası Node/Hardhat tarafı, burası
 * tarayıcı tarafı. Alan sırası EntryPoint'in beklediği sırayla birebir aynı
 * olmak zorunda, çünkü getUserOpHash bunu ABI olarak kodluyor.
 */
export interface UserOperation {
  sender: string;
  nonce: string;
  initCode: string;
  callData: string;
  callGasLimit: string;
  verificationGasLimit: string;
  preVerificationGas: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  paymasterAndData: string;
  signature: string;
}

/**
 * Hesap henüz deploy edilmemişse verificationGasLimit'i yükseltiyoruz:
 * o operasyonda hesabın kendisi de yaratılacak, bu ek gas gerektiriyor.
 */
const GAS_LIMITS = {
  deployed: { callGasLimit: 200_000n, verificationGasLimit: 200_000n, preVerificationGas: 60_000n },
  notDeployed: { callGasLimit: 200_000n, verificationGasLimit: 500_000n, preVerificationGas: 60_000n },
};

export interface BuildTransferOpParams {
  provider: ethers.BrowserProvider;
  ownerAddress: string;
  accountAddress: string;
  isDeployed: boolean;
  factoryAddress: string;
  tokenAddress: string;
  paymasterAddress: string;
  entryPointAddress: string;
  recipient: string;
  amount: bigint;
}

/**
 * Transfer için imzasız bir UserOperation kurar.
 *
 * İki katmanlı çağrı:
 *   dış:  SimpleAccount.execute(token, 0, <iç çağrı>)
 *   iç:   TestToken.transfer(alıcı, miktar)
 */
export async function buildTransferUserOp(params: BuildTransferOpParams): Promise<UserOperation> {
  const {
    provider,
    ownerAddress,
    accountAddress,
    isDeployed,
    factoryAddress,
    tokenAddress,
    paymasterAddress,
    entryPointAddress,
    recipient,
    amount,
  } = params;

  const tokenIface = new ethers.Interface(["function transfer(address to, uint256 amount) returns (bool)"]);
  const innerCallData = tokenIface.encodeFunctionData("transfer", [recipient, amount]);
  const callData = simpleAccountInterface.encodeFunctionData("execute", [tokenAddress, 0, innerCallData]);

  // Hesap henüz zincirde yoksa, onu bu operasyonda yaratacak talimatı ekliyoruz:
  //   initCode = [factory adresi][createAccount(owner, salt) çağrısı]
  // Hesap zaten varsa initCode boş kalır ve deploy maliyeti tekrar ödenmez.
  const factoryIface = new ethers.Interface(FACTORY_ABI);
  const initCode = isDeployed
    ? "0x"
    : ethers.concat([factoryAddress, factoryIface.encodeFunctionData("createAccount", [ownerAddress, ACCOUNT_SALT])]);

  const entryPoint = entryPointContract(entryPointAddress, provider);
  const nonce: bigint = await entryPoint.getNonce(accountAddress, 0);

  const feeData = await provider.getFeeData();
  const maxFeePerGas = feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei");
  const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei");

  const limits = { ...(isDeployed ? GAS_LIMITS.deployed : GAS_LIMITS.notDeployed) };

  // Hesap zincirdeyse asıl çağrının maliyetini ÖLÇÜP limiti daraltıyoruz
  // (bonus: gas optimization). EntryPoint, işlem öncesinde limitler kadar
  // tutarı sponsorun depozitosundan bloke ettiği için şişik bir limit,
  // sponsorun aynı anda üstlenebileceği işlem sayısını gereksiz yere düşürür.
  // Tahmin başarısız olursa sabit değer kalır — akış hiçbir koşulda durmaz.
  if (isDeployed) {
    try {
      const measured = await provider.estimateGas({
        from: entryPointAddress, // execute() yalnızca EntryPoint'ten çağrılabilir
        to: accountAddress,
        data: callData,
      });
      limits.callGasLimit = (measured * 125n) / 100n; // %25 güvenlik payı
    } catch {
      // Ölçüm yapılamadı; varsayılan limit kullanılır.
    }
  }

  return {
    sender: accountAddress,
    nonce: nonce.toString(),
    initCode,
    callData,
    callGasLimit: limits.callGasLimit.toString(),
    verificationGasLimit: limits.verificationGasLimit.toString(),
    preVerificationGas: limits.preVerificationGas.toString(),
    maxFeePerGas: maxFeePerGas.toString(),
    maxPriorityFeePerGas: maxPriorityFeePerGas.toString(),
    // v0.6 düzeni: ilk 20 byte paymaster adresi. Dolu olması "gas'ı paymaster ödesin" demek.
    paymasterAndData: paymasterAddress,
    signature: "0x",
  };
}

/**
 * UserOperation'ı MetaMask'e imzalatır.
 *
 * KRİTİK: bu bir İŞLEM DEĞİL, sadece bir mesaj imzası. MetaMask "Sign Message"
 * penceresi açar ve gas ücreti GÖSTERMEZ — çünkü zincire hiçbir şey gitmiyor.
 * Kullanıcının ETH'i olmasına gerek yok. Zincire gönderme işini relayer yapacak.
 *
 * Hash'i elle hesaplamak yerine EntryPoint'in getUserOpHash'ini çağırıyoruz;
 * tek doğruluk kaynağı zincirin kendisi olsun diye.
 */
export async function signUserOp(
  userOp: UserOperation,
  signer: ethers.Signer,
  provider: ethers.BrowserProvider,
  entryPointAddress: string
): Promise<UserOperation> {
  const entryPoint = entryPointContract(entryPointAddress, provider);
  const userOpHash: string = await entryPoint.getUserOpHash(userOp);
  const signature = await signer.signMessage(ethers.getBytes(userOpHash));
  return { ...userOp, signature };
}
