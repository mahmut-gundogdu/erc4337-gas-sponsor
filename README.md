# ERC-4337 Account Abstraction — Meta Transaction Gas Sponsorship

**Hiç ETH'i olmayan bir cüzdan (A), başka bir cüzdana (B) ERC-20 token gönderir;
işlemin gas faturasını üçüncü bir cüzdan (X, sponsor) öder.**

Sepolia testnet'inde çalışan, uçtan uca kanıtlanmış bir ERC-4337 (EntryPoint
v0.6) uygulaması: akıllı hesap, paymaster, factory, relayer, testler, terminal
demoları ve bir web arayüzü.

---

## İçindekiler

- [Nasıl çalışıyor](#nasıl-çalışıyor)
- [Sepolia deployment adresleri ve doğrulama](#sepolia-deployment-adresleri-ve-doğrulama)
- [Kanıt: başarılı meta transaction](#kanıt-başarılı-meta-transaction)
- [Demo videosu](#demo-videosu)
- [Kurulum](#kurulum)
- [Çalıştırma — terminal (anahtar gerektirmez)](#çalıştırma--terminal-anahtar-gerektirmez)
- [Çalıştırma — Sepolia](#çalıştırma--sepolia)
- [Çalıştırma — web arayüzü (bonus)](#çalıştırma--web-arayüzü-bonus)
- [Testler](#testler)
- [Bonus görevler](#bonus-görevler)
- [Proje yapısı](#proje-yapısı)
- [Kontratlar](#kontratlar)
- [Güvenlik notları ve üretimden farklar](#güvenlik-notları-ve-üretimden-farklar)

---

## Nasıl çalışıyor

Normal bir Ethereum işleminde gas'ı **işlemi gönderen** öder. ERC-4337 bu
zorunluluğu kaldırır: kullanıcı zincire işlem göndermez, yalnızca bir
**UserOperation** imzalar. Onu zincire taşıyan (relayer/bundler) ve parasını
ödeyen (paymaster) ayrı taraflardır.

```
  ownerA (EOA, 0 ETH)
      │  UserOperation İMZALAR — zincire hiçbir şey göndermez
      ▼
  relayer ──handleOps()──▶ EntryPoint (0x5FF1...2789, resmi v0.6)
                                │
                                ├─ 1. SimpleAccount.validateUserOp()      imza doğru mu?
                                ├─ 2. Paymaster.validatePaymasterUserOp() parasını ödüyor musun?
                                ├─ 3. SimpleAccount.execute()             TestToken.transfer(B, x)
                                └─ 4. Paymaster.postOp()                  gerçek maliyet raporlanır
                                     └─ maliyet, X'in EntryPoint'teki depozitosundan düşülür
```

Rol dağılımı:

| Rol | Kim | Ne yapar |
|---|---|---|
| **A** | `SimpleAccount` (akıllı kontrat cüzdanı) | Token'ları tutar, transferi çalıştırır. **Hiç ETH'i yoktur.** |
| **owner(A)** | EOA (MetaMask ya da bir private key) | Yalnızca UserOperation'ı imzalar. **Hiç ETH'i yoktur.** |
| **B** | Normal EOA | Token'ı alan taraf |
| **X** | Sponsor EOA + `PaymasterContract` | EntryPoint'e depozito yatırır; gas faturası buradan düşer |
| **relayer** | ETH'i olan EOA | `handleOps()` çağırıp operasyonu zincire taşır (bundler'ın gönderim rolü) |

Önemli ayrım: işlem anında sponsorun **cüzdan bakiyesi** değişmez; daha önce
yatırdığı **EntryPoint depozitosu** azalır. Kanıt olarak
`EntryPoint.balanceOf(paymaster)` değerinin işlem öncesi/sonrası farkına bakılır
— tüm demolar ve testler bu farkı raporlar.

---

## Sepolia deployment adresleri ve doğrulama

Adreslerin makine tarafından okunabilir hâli: [`deployments/sepolia.json`](deployments/sepolia.json).

| Kontrat | Adres | Kaynak kod |
|---|---|---|
| EntryPoint v0.6 (resmi, eth-infinitism) | [`0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789`](https://sepolia.etherscan.io/address/0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789#code) | ✅ doğrulanmış |
| TestToken (TUSD, 6 decimals) | [`0x7b49bC58e1E8F728374A1ae2d34A1d2f4e326EDd`](https://sepolia.etherscan.io/address/0x7b49bC58e1E8F728374A1ae2d34A1d2f4e326EDd#code) | ✅ Exact Match |
| SimpleAccountFactory | [`0x227440E2f4b16A056008CabC9D873ED0679E8BCc`](https://sepolia.etherscan.io/address/0x227440E2f4b16A056008CabC9D873ED0679E8BCc#code) | ✅ Exact Match |
| SimpleAccount (implementation) | [`0x175Bb9311304d5C1f8CbA38bf9bb7d9701491102`](https://sepolia.etherscan.io/address/0x175Bb9311304d5C1f8CbA38bf9bb7d9701491102#code) | ✅ Exact Match |
| **PaymasterContract** (gas'ı üstlenen) | [`0xEf927B228981F8dd667050253C50f7C052CFf5fa`](https://sepolia.etherscan.io/address/0xEf927B228981F8dd667050253C50f7C052CFf5fa#code) | ✅ Exact Match |

Hesaplar ve cüzdanlar:

| Rol | Adres | Not |
|---|---|---|
| SimpleAccount A — terminal akışı | [`0xd0556BDdaF86bB7215Aab41C0c74FA1317431F43`](https://sepolia.etherscan.io/address/0xd0556BDdaF86bB7215Aab41C0c74FA1317431F43) | sahibi `0xCd5786D6349Df9061c552d0221cDB4F02Ec6a0eB` |
| SimpleAccount A — arayüz akışı (videodaki) | [`0x5dC2b955a287d68c2EA209c55652f8a538E1a588`](https://sepolia.etherscan.io/address/0x5dC2b955a287d68c2EA209c55652f8a538E1a588) | sahibi MetaMask hesabı `0x88602465eb442a7BA08feDEc6609b69905527a09` |
| Sponsor X = relayer | [`0xf8a94019ec3Ba797F896750fb19F09E3350f72C0`](https://sepolia.etherscan.io/address/0xf8a94019ec3Ba797F896750fb19F09E3350f72C0) | paymaster'ın sahibi; depozitoyu yatıran |
| Alıcı B (terminal akışı) | [`0x100f06A49F2Dde36a8908D09a1ED6BD10dEEa536`](https://sepolia.etherscan.io/address/0x100f06A49F2Dde36a8908D09a1ED6BD10dEEa536) | |

> **Neden iki tane SimpleAccount adresi var?** Hesap adresi
> `(owner, salt)` ikilisinden CREATE2 ile türetilir. Terminal akışında owner
> `.env`'deki `ACCOUNT_OWNER_PRIVATE_KEY`, arayüz akışında ise bağlı MetaMask
> hesabıdır — farklı owner, farklı hesap adresi. İkisi de aynı factory'den,
> aynı implementation'a bakan birer klondur.

> **Hesap adreslerinde neden "doğrulanmış kaynak" yok?** Onlar EIP-1167 minimal
> proxy'dir: 45 byte'lık, sadece implementation'a `delegatecall` yapan kod.
> Doğrulanan kaynak, hepsinin arkasındaki
> [implementation](https://sepolia.etherscan.io/address/0x175Bb9311304d5C1f8CbA38bf9bb7d9701491102#code)'dır;
> Etherscan proxy'yi tanıyıp aynı ABI'yi gösterir.

Doğrulamayı kendi deployment'ınız için tekrar çalıştırmak:

```bash
npm run verify:sepolia
```

Script `deployments/sepolia.json`'daki adresleri okur, factory'den
implementation adresini alır ve dört kontratı da doğrular. `ETHERSCAN_API_KEY`
varsa Etherscan'i kullanır; yoksa (ya da Etherscan reddederse) Sourcify'a düşer.
Zaten doğrulanmış kontratlar hata değil, başarı sayılır — tekrar tekrar
çalıştırmak güvenlidir.

---

## Kanıt: başarılı meta transaction

**Transaction hash:**
[`0xd4a2714180fce85337c104fa59f85ee4f89a718d1a2f966f0ea5026ceaf99d5a`](https://sepolia.etherscan.io/tx/0xd4a2714180fce85337c104fa59f85ee4f89a718d1a2f966f0ea5026ceaf99d5a)
(blok 11522450, status: success)

İşlemin içindeki üç log, iddianın üç parçasını tek tek kanıtlıyor:

| Olay | İçerik | Ne kanıtlıyor |
|---|---|---|
| `Transfer` (TestToken) | `0x5dC2b955…` → `0x53F28a9d…`, 25 TUSD | A'dan B'ye transfer **gerçekleşti** |
| `GasSponsored` (Paymaster) | account `0x5dC2b955…`, actualGasCost **0.000460622137222935 ETH** | Faturayı **paymaster üstlendi** |
| `UserOperationEvent` (EntryPoint) | sender `0x5dC2b955…`, **paymaster `0xEf927B22…`**, success `true`, actualGasCost 0.000477748786393785 ETH | Operasyon ERC-4337 üzerinden geçti ve gas'ı paymaster ödedi |

Ek kanıtlar:

- İşlemi zincire gönderen adres relayer'dır (`0xf8a9…72C0`) — A'nın sahibi
  `0x8860…7a09` bu işlemde **hiçbir ETH harcamadı**; zaten bakiyesi de yok.
- `A`'nın (akıllı hesabın) ETH bakiyesi işlem öncesi ve sonrası **0**.
- Sponsorun EntryPoint depozitosu tam olarak `actualGasCost` kadar azaldı.

Bunu kendiniz doğrulamak için, zincirden okuyan hazır script:

```bash
npx hardhat run scripts/checkState.ts --network sepolia
```

---

## Demo videosu

▶️ https://youtu.be/UnuLVVB5eEw

---

## Kurulum

**Gereksinim:** Node.js 18+

```bash
npm install
```

Proje kökünde **tek bir** kurulum yeterli. `frontend/` ve `relayer/`
klasörlerinde ayrı `package.json` **yoktur** — kontrat, arayüz ve relayer
bağımlılıklarının hepsi kökteki `package.json` içindedir.

| Nereye ait | Paketler |
|---|---|
| Kontratlar | `hardhat`, `@account-abstraction/contracts` (0.6.0), `@openzeppelin/contracts` |
| Arayüz | `react`, `react-dom`, `vite` |
| Relayer | `express`, `cors` |
| Ortak | `ethers` (v6), `typescript`, `ts-node`, `dotenv` |

Ortam değişkenleri (yalnızca Sepolia için gerekir):

```bash
cp .env.example .env
```

| Değişken | Zorunlu mu | Ne işe yarar |
|---|---|---|
| `SEPOLIA_RPC_URL` | Sepolia için | RPC adresi — [Alchemy](https://alchemy.com) / [Infura](https://infura.io)'dan ücretsiz |
| `DEPLOYER_PRIVATE_KEY` | Sepolia için | Deployer + sponsor + relayer. İçinde test ETH'i olmalı |
| `ACCOUNT_OWNER_PRIVATE_KEY` | Terminal akışı için | Akıllı hesabın sahibi — **sadece imzalar, ETH'i olmamalı** |
| `ETHERSCAN_API_KEY` | Hayır | Kaynak kod doğrulaması için (yoksa Sourcify kullanılır) |

Diğer tüm değişkenler isteğe bağlıdır ve [`.env.example`](.env.example) içinde
tek tek açıklanmıştır.

> Arayüzü kullanacaksanız `ACCOUNT_OWNER_PRIVATE_KEY` **gerekmez** — orada
> owner rolünü MetaMask üstlenir.

---

## Çalıştırma — terminal (anahtar gerektirmez)

Hiçbir kurulum, private key veya test ETH'i gerektirmez: kendi geçici ağını
kurar, kontratları deploy eder, sponsorlu transferi yapar ve öncesi/sonrası
tablosunu basar.

```bash
npx hardhat run scripts/demonstrateMetaTx.ts
```

Çıktının özeti (local çalıştırma):

```
  A token bakiyesi     1000.0 TUSD   ->   975.0 TUSD
  B token bakiyesi        0.0 TUSD   ->    25.0 TUSD
  A ETH bakiyesi          0.0 ETH    ->     0.0 ETH
  A'nın sahibi ETH        0.0 ETH    ->     0.0 ETH
  Sponsor depozitosu      1.0 ETH    ->     0.99978… ETH
  ✓ B tam olarak 25.0 TUSD aldı
  ✓ A hiç ETH harcamadı (ne kontrat ne de sahibi)
  ✓ Gas ücreti sponsorun depozitosundan düşüldü
```

Diğer demolar:

```bash
npx hardhat run scripts/demonstrateBatch.ts           # bonus: batch işlemler
```

```bash
npx hardhat run scripts/demonstrateCounterfactual.ts  # hesap adresi deploy'dan önce
```

Testler:

```bash
npx hardhat test
```

---

## Çalıştırma — Sepolia

`.env` içinde `SEPOLIA_RPC_URL`, `DEPLOYER_PRIVATE_KEY` ve
`ACCOUNT_OWNER_PRIVATE_KEY` gerekir. Owner anahtarını üretmek için:

```bash
npm run wallet:new
```

> Bu cüzdana **ETH göndermeyin.** Sıfır bakiyeli kalması, gas'ı sponsorun
> ödediğinin kanıtıdır.

**1. Ön kontrol** (harcama yapmaz) — RPC bağlantısı, bakiye, EntryPoint'in
yerinde olduğu ve owner cüzdanının gerçekten boş olduğu doğrulanır:

```bash
npm run preflight
```

**2. Kontratları deploy et** — adresler `deployments/sepolia.json`'a yazılır:

```bash
npm run deploy:sepolia
```

**3. Kaynak kodu doğrula** (Etherscan / Sourcify):

```bash
npm run verify:sepolia
```

**4. Sponsor depozitosunu yatır** — depozito zaten hedefi karşılıyorsa hiç ETH
göndermez, tekrar çalıştırmak güvenlidir:

```bash
npm run fund:sepolia
```

**5. Uçtan uca demo** (token basar, transferi yapar, öncesi/sonrası tablosunu ve
Etherscan linkini basar):

```bash
npm run demo:sepolia
```

Zincirdeki anlık durumu (token/ETH bakiyeleri, paymaster depozitosu, nonce)
görmek için:

```bash
npx hardhat run scripts/checkState.ts --network sepolia
```

### Yeni bir "müşteri" cüzdanıyla adım adım senaryo

Görev tanımındaki test senaryosunu sıfırdan canlandırır:

```bash
npm run customer:new:sepolia
```

Size bir **owner private key** ve **akıllı hesap adresi** verir. Hesap henüz
zincirde yoktur; adresi önceden hesaplanmıştır (counterfactual).

```bash
TARGET_ADDRESS=<akıllı_hesap_adresi> AMOUNT_TOKENS=100 npm run customer:mint:sepolia
```

> Adresi **akıllı hesaptan** alın, owner adresinden değil. Token'lar akıllı
> hesapta durur; owner yalnızca imza atar.

```bash
OWNER_PRIVATE_KEY=<owner_key> RECIPIENT_ADDRESS=<hedef_adres> npm run customer:sweep:sepolia
```

Hesap ilk kez kullanılıyorsa **aynı işlem içinde** deploy edilir ve transfer
yapılır; bedelini yine sponsor öder. Çıktıda tx hash, Etherscan linki ve
öncesi/sonrası bakiyeler görünür.

---

## Çalıştırma — web arayüzü (bonus)

Kontrat adresleri repoda hazır geldiği için yeniden deploy gerekmez; `.env`
içinde `SEPOLIA_RPC_URL` ve `DEPLOYER_PRIVATE_KEY` yeterlidir.

> **Kendi kontratlarınızla çalıştıracaksanız:** paymaster'a depozito yatırmak ve
> token basmak kontrat sahibinin yetkisindedir; yukarıdaki adresler bu repoyu
> hazırlayan hesaba aittir. Önce kendi kurulumunuzu yapın:
> `npm run deploy:sepolia && npm run fund:sepolia`

İki terminal gerekir.

```bash
npm run relayer
```

```bash
npm run frontend
```

Sonra tarayıcıda http://localhost:5173 adresini açın.

**Adım adım kullanım**

1. **Cüzdanı seç** — kurulu cüzdanlar listelenir, seçtiğiniz açılır ve
   Sepolia'ya geçmenizi ister.
2. Arayüz, bağlı adresinizden **akıllı hesabınızın adresini hesaplar**.
3. **Token bas** düğmesiyle akıllı hesabınıza test tokeni yükleyin.
4. Alıcı adresi ve miktarı girip **Sponsorlu Gönder**'e basın.
5. Cüzdan **"Sign Message"** penceresi açar — dikkat: **gas ücreti yazmaz**.
6. İşlem tamamlanır; **cüzdanınızın ETH bakiyesi değişmez**.

> Ekrandaki *"Cüzdanınızın ETH bakiyesi"* satırı en güçlü kanıttır: işlemden
> önce de sonra da aynıdır. Demoyu boş bir hesapla çekin — `0.000000 ETH`
> görüntüsü anlatıyı tek bakışta kanıtlar.

**Bağlı cüzdan = owner.** MetaMask'teki adresiniz akıllı hesabın *sahibidir*;
imzayı o atar. Token'lar ise ayrı bir adreste — akıllı hesapta — durur.

**Neden ayrı bir relayer sunucusu var?** İşlemi zincire gönderen cüzdanın
private key'i gerekir. O anahtar tarayıcıya konulamaz — JavaScript paketine
gömülen anahtarı herkes okur. Bu yüzden anahtar sunucuda kalır; tarayıcı
yalnızca imzalı UserOperation'ı yollar. Gerçek sistemlerde bu rolü
Pimlico/Alchemy gibi bundler servisleri üstlenir.

---

## Testler

```bash
npx hardhat test
```

22 test, üç dosyada:

| Dosya | Kapsam |
|---|---|
| [`test/MetaTx.test.ts`](test/MetaTx.test.ts) | Mutlu yol (A→B transfer, gas'ı sponsor öder), `GasSponsored` olayının gerçek maliyeti raporlaması, replay koruması; **negatif testler**: yanlış imza, sponsorlanmayan hesap, yetersiz depozito, operasyon başına maliyet tavanı, sponsorluğun geri alınması; erişim kontrolü; ön ödeme hesabı |
| [`test/CounterfactualDeployment.test.ts`](test/CounterfactualDeployment.test.ts) | Hesap adresinin deploy'dan önce hesaplanabilmesi, kontrat yokken token alabilmesi, ilk sponsorlu işlemde deploy+transfer'in tek işlemde olması, ikinci işlemde deploy maliyetinin tekrarlanmaması, aynı salt'ın farklı owner'lar için farklı adres üretmesi (front-running koruması) |
| [`test/BatchAndGas.test.ts`](test/BatchAndGas.test.ts) | **Bonus**: tek UserOperation ile 3 alıcıya transfer, batch'in 3 ayrı operasyondan ucuz olması, dizi uzunluğu ve erişim kontrolü; dinamik gas tahmininin sabit limitlerden daha az gas faturalaması |

Testler local Hardhat ağında gerçek EntryPoint v0.6 kontratını deploy edip
kullanır — yani `handleOps` yolu birebir zincirdeki gibi çalışır, taklit yoktur.

---

## Bonus görevler

### 1. Frontend arayüzü (15 puan) — ✅

MetaMask (ve EIP-6963 ile diğer kurulu cüzdanlar) ile bağlanan, akıllı hesap
adresini hesaplayan, token basan ve sponsorlu transfer gönderen React arayüzü.
Ayrıntı: [Çalıştırma — web arayüzü](#çalıştırma--web-arayüzü-bonus).

### 2. Batch operations (40 puan) — ✅

`SimpleAccount.executeBatch(address[] dest, bytes[] func)` birden fazla çağrıyı
**tek UserOperation** içinde çalıştırır. ERC-4337'nin operasyon başına sabit
maliyeti (imza doğrulama, paymaster doğrulama, postOp, nonce güncellemesi) bir
kereye iner.

```bash
npx hardhat run scripts/demonstrateBatch.ts
```

Script aynı 3 transferi iki yoldan yapıp faturayı karşılaştırır. Ölçülen sonuç
(local ağ, 3 alıcı):

| Yöntem | Sponsora maliyet |
|---|---|
| 3 ayrı UserOperation | 0.000541 ETH |
| 1 batch UserOperation | 0.000226 ETH |
| **Tasarruf** | **%58** |

Sepolia'da aynı karşılaştırma: `npm run demo:batch:sepolia`.

### 3. Gas limit optimization (20 puan) — ✅

Limitler sabit tahmin yerine **ölçülerek** belirlenir
([`scripts/lib/gas.ts`](scripts/lib/gas.ts)):

- `callGasLimit` — `eth_estimateGas` ile, EntryPoint'ten yapılacak asıl çağrı
  ölçülür (+%25 güvenlik payı).
- `verificationGasLimit` — imza doğrulaması için ölçülmüş taban; `initCode`
  varsa hesabın deploy maliyeti de ölçülüp eklenir.
- `preVerificationGas` — calldata'nın byte maliyeti (sıfır byte 4, dolu byte 16
  gas) + EntryPoint'in sabit overhead'i.

Neden önemli: EntryPoint, işlem **öncesinde** limitler kadar tutarı sponsorun
depozitosundan bloke eder ve paymaster'lı operasyonlarda `verificationGasLimit`
**üç kez** sayılır. Şişik limit, sponsorun aynı anda üstlenebileceği işlem
sayısını düşürür.

Ölçülen etki (`scripts/demonstrateMetaTx.ts` çıktısı):

```
Dinamik gas tahmini:  860000 -> 420373 gas ön ödeme (%51 daha az bloke)
  callGasLimit 74813 | verificationGasLimit 100000 | preVerificationGas 45560
```

Faturalanan gerçek gas da düşer (`preVerificationGas` doğrudan faturaya
eklendiği için): testte 127.112 → 112.444 gas. Tahmin herhangi bir sebeple
başarısız olursa sabit varsayılanlara düşülür; demo hiçbir koşulda tahmin
yüzünden durmaz. Arayüz de aynı yaklaşımı kullanır
([`frontend/src/lib/userOp.ts`](frontend/src/lib/userOp.ts)).

---

## Proje yapısı

```
contracts/
  SimpleAccount.sol          ERC-4337 akıllı hesap (A) — validateUserOp, execute, executeBatch
  SimpleAccountFactory.sol   CREATE2 + EIP-1167 klon factory (counterfactual adres)
  PaymasterContract.sol      Gas'ı üstlenen paymaster — whitelist, limit, muhasebe
  TestToken.sol              6 decimals'lı ERC-20 (TUSD)
scripts/
  lib/userOp.ts              UserOperation kurma, imzalama, ön ödeme hesabı
  lib/gas.ts                 Dinamik gas tahmini (bonus)
  lib/roles.ts               A / B / X / relayer rollerinin ağa göre çözülmesi
  lib/setup.ts               Demo script'lerinin ortak kurulumu
  lib/deployments.ts         deployments/<ağ>.json okuma-yazma, Etherscan linkleri
  deploy.ts                  Kontratları deploy eder
  verify.ts                  Etherscan / Sourcify kaynak doğrulaması
  fundSponsor.ts             Sponsor depozitosunu yatırır
  preflight.ts               Sepolia öncesi harcamasız kontrol listesi
  demonstrateMetaTx.ts       ANA DEMO — sponsorlu transfer, öncesi/sonrası tablosu
  demonstrateBatch.ts        Bonus demo — batch vs ayrı operasyon maliyeti
  demonstrateCounterfactual.ts  Adres hesaplama + ilk işlemde deploy
  generateCustomerWallet.ts / mintTo.ts / sweepAccount.ts   Müşteri senaryosu
  checkState.ts              Zincirdeki anlık durum raporu
relayer/server.ts            Arayüzün kullandığı minimal bundler (/config, /mint, /relay)
frontend/src/                React arayüzü (cüzdan seçimi, imza, sponsorlu gönderim)
test/                        22 test (yukarıdaki tablo)
deployments/sepolia.json     Deploy edilmiş adresler
```

---

## Kontratlar

**`SimpleAccount`** — `BaseAccount`'tan türeyen ERC-4337 hesabı.
`_validateSignature` imzayı owner'a karşı doğrular (geçersizse revert etmez,
standardın istediği gibi `SIG_VALIDATION_FAILED` döner); `execute` ve
`executeBatch` yalnızca EntryPoint'ten ya da owner'dan çağrılabilir. Owner
constructor yerine `initialize()` ile ayarlanır, çünkü hesaplar klon (proxy)
olarak yaratılır ve proxy'ler constructor çalıştırmaz.

**`SimpleAccountFactory`** — implementation'ı bir kez deploy eder, her kullanıcı
için `Clones.cloneDeterministic` ile 45 byte'lık bir proxy yaratır. Adres
`(owner, salt)` ikilisinden türetilir; owner salt'a karıştırıldığı için
başkasının sizin adresinizi kapması (front-running) mümkün değildir.
`computeAccountAddress` adresi deploy etmeden verir — token'lar hesap zincirde
yokken bile gönderilebilir.

**`PaymasterContract`** — `BasePaymaster` türevi. `validatePaymasterUserOp` üç
kontrol yapar: hesap sponsorluk listesinde mi, operasyonun azami maliyeti tavanı
aşıyor mu, depozito rezervin altına iniyor mu. `postOp` gerçek maliyeti
toplayıp `GasSponsored` olayını yayar — sponsorluğun on-chain kanıtı budur.

**`TestToken`** — 6 decimals'lı ERC-20 (USDC/USDT'yi taklit eder), sahibinin
`mint` edebildiği test tokeni.

---

## Güvenlik notları ve üretimden farklar

Bu bir görev/demo projesidir. Üretimde farklı yapılması gerekenler kod
içinde de not düşülmüştür:

- **Whitelist yerine imzalı sponsorluk.** Paymaster şu an hesap bazlı bir
  whitelist tutuyor; bu her yeni kullanıcı için bir on-chain işlem demek.
  Üretimde `VerifyingPaymaster` deseni kullanılır: sponsor, operasyonu zincir
  dışında imzalar, paymaster imzayı doğrular.
- **Relayer'ın otomatik whitelist'i** (`AUTO_WHITELIST=true`) demoyu akıcı
  kılmak içindir; sponsorun depozitosunu isteyen herkese açar. Kapatmak için
  `.env`'de `AUTO_WHITELIST=false`.
- **`/mint` uç noktası** bir testnet musluğudur; gerçek bir üründe token basma
  yetkisi dışarı açılmaz.
- **Relayer bir bundler değildir** — mempool, paket oluşturma, ERC-7562
  doğrulama kuralları yoktur; yalnızca `handleOps` çağırır. Üretimde
  Pimlico/Alchemy gibi bundler servisleri kullanılır.
- **Anahtarlar** `.env`'de durur ve `.gitignore` `.env*` desenini kapsar
  (`.env.example` hariç). Repoda hiçbir private key bulunmaz.
- Hesaplar **upgrade edilemez** (UUPS yerine `Clones`) — bilinçli bir
  sadeleştirme; "implementation'ı kim değiştirebilir" sorusu kapsam dışı.
