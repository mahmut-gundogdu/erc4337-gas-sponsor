# Sepolia deploy — hızlı komut listesi

Ayrıntılı açıklamalar ve adres/kanıt tabloları için [README.md](README.md).
Bu dosya yalnızca sırayı hatırlatan bir kopya kâğıdıdır.

Ön koşul: `.env` içinde `SEPOLIA_RPC_URL`, `DEPLOYER_PRIVATE_KEY` ve
`ACCOUNT_OWNER_PRIVATE_KEY` dolu olmalı (`npm run wallet:new` ile owner anahtarı
üretebilirsiniz — o cüzdana ETH göndermeyin).

```bash
npm run preflight          # 1. Harcamasız kontrol: RPC, bakiye, EntryPoint, owner boş mu
```

```bash
npm run deploy:sepolia     # 2. Kontratları deploy et -> deployments/sepolia.json
```

```bash
npm run verify:sepolia     # 3. Kaynak kodu doğrula (Etherscan / Sourcify)
```

```bash
npm run fund:sepolia       # 4. Sponsor depozitosunu EntryPoint'e yatır
```

```bash
npm run demo:sepolia       # 5. Uçtan uca sponsorlu transfer + öncesi/sonrası tablosu
```

## Yeni bir müşteri cüzdanıyla senaryo

```bash
npm run customer:new:sepolia
```

```bash
TARGET_ADDRESS=<akıllı_hesap_adresi> AMOUNT_TOKENS=100 npm run customer:mint:sepolia
```

```bash
OWNER_PRIVATE_KEY=<owner_key> RECIPIENT_ADDRESS=<alıcı_adres> npm run customer:sweep:sepolia
```

## Durum kontrolü

```bash
npx hardhat run scripts/checkState.ts --network sepolia
```
