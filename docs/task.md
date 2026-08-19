# Account Abstraction & Meta Transaction Sponsorship Task

## Görev Özeti

Bu görevde, Sepolia testnet'inde Account Abstraction (ERC-4337) kullanarak meta transaction sponsorship sistemi geliştireceksiniz. A cüzdanından B cüzdanına token transferi gerçekleştirirken, gas fee'leri X cüzdanından (sponsor) kesilecek.

## Teknik Gereksinimler

### 1. Smart Contract Geliştirme

- **SimpleAccount Contract**: ERC-4337 uyumlu basit bir account contract'ı
- **PaymasterContract**: Gas fee sponsorship için paymaster contract'ı
- **TestToken**: Transfer işlemleri için basit ERC-20 token

### 2. Kullanılacak Teknolojiler

- **Network**: Sepolia Testnet
- **Framework**: Hardhat veya Foundry
- **Library**: ethers.js, web3.js veya viem.sh
- **Account Abstraction**: ERC-4337 standartları

## Görev Detayları

### Adım 1: Environment Setup

```bash
# Gerekli paketlerin kurulumu
npm install ethers hardhat @account-abstraction/contracts
```

### Adım 2: Smart Contract'ların Yazılması

#### A. SimpleAccount Contract

```solidity
// Account Abstraction için basit wallet contract'ı
// ERC-4337 IAccount interface'ini implement etmeli
// validateUserOp ve execute fonksiyonları gerekli
```

#### B. PaymasterContract

```solidity
// Gas sponsorship için paymaster
// validatePaymasterUserOp implement etmeli
// Sponsor cüzdan bakiye kontrolü yapmalı
```

#### C. TestToken Contract

```solidity
// Basit ERC-20 token
// Transfer işlemleri için kullanılacak
// USDC veya USDT kullanılabilir
```

### Adım 3: Deployment Script'i

- Contracts'ları Sepolia'ya deploy etme
- EntryPoint contract'ı ile entegrasyon
- Initial setup işlemleri

### Adım 4: Meta Transaction Implementation

```javascript
// UserOperation oluşturma
const userOp = {
  sender: accountAddress,
  nonce: nonce,
  initCode: "0x",
  callData: transferCallData,
  callGasLimit: callGasLimit,
  verificationGasLimit: verificationGasLimit,
  preVerificationGas: preVerificationGas,
  maxFeePerGas: maxFeePerGas,
  maxPriorityFeePerGas: maxPriorityFeePerGas,
  paymasterAndData: paymasterAndData, // Sponsor bilgisi
  signature: signature
};
```

### Adım 5: Test Senaryosu

1. A cüzdanı oluştur (SimpleAccount)
2. B normal cüzdan oluştur
3. X sponsor cüzdan oluştur ve ETH yükle
4. TestToken mint et A'ya
5. A'dan B'ye token transfer et (gas X'den kesilsin) (USDC, USDT vs. herhangi bir token olabilir)
6. Transaction'ı verify et

## Beklenen Çıktılar

### 1. Code Repository

- Tüm contract'lar ve script'ler
- README dosyası ile setup talimatları
- Test dosyaları

### 2. Deployed Contracts

- Sepolia'da deploy edilmiş contract adresleri
- Etherscan link'leri ile verification

### 3. Demo Script

```javascript
// Ana demo fonksiyonu
async function demonstrateMetaTx() {
  // 1. Setup accounts
  // 2. Deploy contracts
  // 3. Fund sponsor
  // 4. Execute sponsored transaction
  // 5. Verify results
  console.log("Transaction successful!");
  console.log("Gas paid by sponsor:", sponsorAddress);
}
```

### 4. Transaction Hash

- Başarılı meta transaction'ın Sepolia Etherscan hash'i
- Gas fee'nin sponsor tarafından ödendiğinin kanıtı

## Değerlendirme Kriterleri

### Teknik Uygulama (40 puan)

- Contract'ların doğru implementasyonu
- ERC-4337 standartlarına uyum
- Code quality ve best practices

### Fonksiyonellik (30 puan)

- Meta transaction'ın başarılı çalışması
- Gas sponsorship'in doğru işlemesi

### Dokumentasyon (20 puan)

- Açık ve anlaşılır README
- Code comment'leri
- Setup talimatları

### Demo & Sunum (10 puan)

- Canlı demo yapabilme
- Teknik detayları açıklayabilme
- Soruları yanıtlayabilme

## Bonus Görevler (İsteğe Bağlı)

### 1. Frontend Interface (15 Puan)

- Simple web interface ile transaction gönderme
- Wallet connect entegrasyonu

### 2. Batch Operations (40 Puan)

- Birden fazla işlemi tek UserOperation'da

### 3. Gas Limit Optimization (20 Puan)

- Dynamic gas estimation
- Gas cost optimization

## Kaynaklar

### Dokumentasyon

- ERC-4337 Standard
- Account Abstraction Docs
- Sepolia Testnet

### Tools

- Sepolia Faucet
- Hardhat Documentation
- EntryPoint Contract

## Teslim Gereksinimleri

1. **GitHub Repository**: Tüm code ve documentation
2. **Deployed Contract Addresses**: Sepolia testnet adresleri
3. **Demo Video**: 3-5 dakikalık çalışır demo
4. **Transaction Hash**: Başarılı meta transaction kanıtı

## Süre

- **Toplam Süre**: 29 Mayıs 2025
- **Sunum**: 15 dakika demo
