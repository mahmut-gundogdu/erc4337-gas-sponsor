import { ethers } from "ethers";

/**
 * Yeni bir cüzdan üretir.
 *
 * A cüzdanının sahibi (ACCOUNT_OWNER_PRIVATE_KEY) için kullanılır. Bu cüzdana
 * ASLA ETH göndermeyin — demonun tüm amacı, bu cüzdan hiç ETH'e sahip
 * olmadan işlem yapabildiğini göstermektir.
 */
const wallet = ethers.Wallet.createRandom();

console.log(`\nYeni cüzdan üretildi:\n`);
console.log(`  Adres:       ${wallet.address}`);
console.log(`  Private key: ${wallet.privateKey}`);
console.log(`\n.env dosyanıza ekleyin:\n`);
console.log(`  ACCOUNT_OWNER_PRIVATE_KEY=${wallet.privateKey}`);
console.log(`\nUyarı: bu cüzdana ETH GÖNDERMEYİN. Sıfır bakiyeli kalması,`);
console.log(`gas'ın sponsor tarafından ödendiğinin kanıtıdır.\n`);
