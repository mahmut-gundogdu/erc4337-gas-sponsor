# ERC-4337 Gas Sponsorship

ETH'i olmayan bir cüzdan token gönderir; gas ücretini sponsor öder.

---
## Frontend lokalde çalıştırılması

**Gereksinim:** Node.js 18+

### 1. Bağımlılıklar

Proje kökünde **tek bir** kurulum yeterli:

```bash
npm install
```

`frontend/` ve `relayer/` klasörlerinde ayrı bir `package.json` **yoktur** —
kontrat, arayüz ve relayer bağımlılıklarının hepsi kökteki `package.json`
içindedir. Yani o klasörlere girip tekrar `npm install` çalıştırmanıza gerek
kalmaz.

| Nereye ait | Paketler |
|---|---|
| Kontratlar | `hardhat`, `@account-abstraction/contracts`, `@openzeppelin/contracts` |
| Arayüz | `react`, `react-dom`, `vite` |
| Relayer | `express`, `cors` |
| Ortak | `ethers`, `typescript`, `ts-node`, `dotenv` |

### 2. Ortam değişkenleri

```bash
cp .env.example .env
```

`.env` içinde iki alanı doldurmanız yeterli:

| Değişken | Ne işe yarar |
|---|---|
| `SEPOLIA_RPC_URL` | Sepolia RPC adresi — [Alchemy](https://alchemy.com) veya [Infura](https://infura.io)'dan ücretsiz alınır |
| `DEPLOYER_PRIVATE_KEY` | Relayer/sponsor cüzdanı — imzalı işlemleri zincire gönderir. İçinde Sepolia test ETH'i olmalı |

Kontrat adresleri `deployments/sepolia.json` içinde repoda hazır geldiği için
yeniden deploy etmenize gerek yok.

> **Kendi cüzdanınızla çalıştıracaksanız:** paymaster'a depozito yatırmak ve
> token basmak kontrat sahibinin yetkisindedir. Yukarıdaki adresler bana ait
> olduğu için önce kendi kontratlarınızı kurun:
> ```bash
> npm run deploy:sepolia && npm run fund:sepolia
> ```

> A cüzdanının sahibi artık MetaMask olduğundan `ACCOUNT_OWNER_PRIVATE_KEY`
> frontend için **gerekmez** — onu yalnızca terminal script'leri kullanır.

Kurulum bu kadar. Çalıştırma komutları için aşağıdaki
[Çalıştırma](#çalıştırma) bölümüne geçin.

---

## Frontend Demo

### Video

▶️ https://youtu.be/UnuLVVB5eEw

### Sepolia adresleri

| Rol | Adres |
|---|---|
| Owner (imzalayan EOA) | `0x88602465eb442a7BA08feDEc6609b69905527a09` |
| Simple Account (akıllı hesap) | `0x5dC2b955a287d68c2EA209c55652f8a538E1a588` |
| **Paymaster** (gas'ı üstlenen kontrat) | `0xEf927B228981F8dd667050253C50f7C052CFf5fa` |
| Relayer (işlemi zincire ileten EOA) | `0xf8a94019ec3Ba797F896750fb19F09E3350f72C0` |
| EntryPoint v0.6 (resmi) | `0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789` |

**Transfer kanıtı:**
https://sepolia.etherscan.io/tx/0xd4a2714180fce85337c104fa59f85ee4f89a718d1a2f966f0ea5026ceaf99d5a

### Çalıştırma

İki terminal gerekir.

Terminal 1 — relayer:

```bash
npm run relayer
```

Terminal 2 — arayüz:

```bash
npm run frontend
```

Sonra tarayıcıda http://localhost:5173 adresini açın.

### Adım adım kullanım

1. **Cüzdanı seç** — kurulu cüzdanlar listelenir, seçtiğiniz açılır ve Sepolia'ya geçmenizi ister.
2. Arayüz, bağlı adresinizden **akıllı hesabınızın adresini hesaplar**.
3. **Token bas** düğmesiyle akıllı hesabınıza test tokeni yükleyin.
4. Alıcı adresi ve miktarı girip **Sponsorlu Gönder**'e basın.
5. Cüzdan **"Sign Message"** penceresi açar — dikkat: **gas ücreti yazmaz**.
6. İşlem tamamlanır; **cüzdanınızın ETH bakiyesi değişmez**.

> Ekrandaki *"Cüzdanınızın ETH bakiyesi"* satırı en güçlü kanıttır: işlemden
> önce de sonra da aynıdır. Demoyu boş bir hesapla çekin — `0.000000 ETH`
> görüntüsü anlatıyı tek bakışta kanıtlar.

### Bağlı cüzdan = owner

MetaMask'teki adresiniz akıllı hesabın **sahibidir**; imzayı o atar. Token'lar
ise ayrı bir adreste — akıllı hesapta — durur. Üstteki **Hesap değiştir** /
**Bağlantıyı kes** düğmeleriyle başka bir hesaba geçebilirsiniz.

### Neden ayrı bir relayer sunucusu var?

İşlemi zincire gönderen cüzdanın private key'i gerekir. O anahtar tarayıcıya
konulamaz — JavaScript paketine gömülen anahtarı herkes okur. Bu yüzden anahtar
sunucuda kalır; tarayıcı yalnızca imzalı UserOperation'ı yollar. Gerçek
sistemlerde bu rolü Pimlico/Alchemy gibi bundler servisleri üstlenir.

---

## Frontend olmadan çalıştırma (sadece terminal)

Arayüz bir **bonus**tu;. Aşağıdaki
adımlar aynı işi tamamen terminalden yapar — tarayıcı, MetaMask ve relayer
sunucusu gerekmez.

### En hızlı yol: anahtarsız local demo

Hiçbir kurulum, private key veya test ETH'i gerektirmez. Kendi geçici ağını
kurar, kontratları deploy eder, sponsorlu transferi yapar ve öncesi/sonrası
tablosunu basar:

```bash
npm install
```

```bash
npx hardhat run scripts/demonstrateMetaTx.ts
```

Testleri çalıştırmak için (16 test):

```bash
npx hardhat test
```

Counterfactual deployment'ı ayrıca görmek için:

```bash
npx hardhat run scripts/demonstrateCounterfactual.ts
```

### Sepolia'da çalıştırma

`.env` içinde **üç** değişken gerekir — arayüzdekilere ek olarak
`ACCOUNT_OWNER_PRIVATE_KEY` de lazım, çünkü burada owner rolünü MetaMask değil
bu anahtar üstlenir:

| Değişken | Ne işe yarar |
|---|---|
| `SEPOLIA_RPC_URL` | Sepolia RPC adresi |
| `DEPLOYER_PRIVATE_KEY` | Deployer + sponsor + relayer. İçinde test ETH'i olmalı |
| `ACCOUNT_OWNER_PRIVATE_KEY` | Akıllı hesabın sahibi — **sadece imzalar, ETH'i olmamalı** |

Owner anahtarını üretmek için:

```bash
npm run wallet:new
```

> Bu cüzdana **ETH göndermeyin.** Sıfır bakiyeli kalması, gas'ı sponsorun
> ödediğinin kanıtıdır.

#### 1. Ön kontrol (harcama yapmaz)

RPC bağlantısını, bakiyenizi, EntryPoint'in yerinde olduğunu ve owner
cüzdanının gerçekten boş olduğunu doğrular:

```bash
npm run preflight
```

#### 2. Kontratları deploy et

```bash
npm run deploy:sepolia
```

Adresler `deployments/sepolia.json` dosyasına yazılır.

#### 3. Sponsor depozitosunu yatır

```bash
npm run fund:sepolia
```

Depozito zaten hedefi karşılıyorsa hiç ETH göndermez — tekrar tekrar
çalıştırmak güvenlidir.

#### 4. Müşteri cüzdanı üret

```bash
npm run customer:new:sepolia
```

Size bir **owner private key** ve **akıllı hesap adresi** verir. Hesap henüz
zincirde yoktur; adresi önceden hesaplanmıştır (counterfactual). Çıktıdaki
private key'i saklayın, son adımda gerekecek.

#### 5. O hesaba token gönder

```bash
TARGET_ADDRESS=<akıllı_hesap_adresi> AMOUNT_TOKENS=100 npm run customer:mint:sepolia
```

> Adresi **akıllı hesaptan** alın, owner adresinden değil. Token'lar akıllı
> hesapta durur; owner yalnızca imza atar.

#### 6. Hesabı sponsorlu işlemle süpür

```bash
OWNER_PRIVATE_KEY=<owner_key> RECIPIENT_ADDRESS=<hedef_adres> npm run customer:sweep:sepolia
```

Hesap ilk kez kullanılıyorsa **aynı işlem içinde** deploy edilir ve transfer
yapılır; bedelini yine sponsor öder. Çıktıda tx hash, Etherscan linki ve
öncesi/sonrası bakiyeler görünür.

### Tek komutla uçtan uca Sepolia demosu

Yukarıdaki 4–6 adımları tek seferde yapan hazır demo:

```bash
npm run demo:sepolia
```

### Zincirdeki anlık durumu görmek

```bash
npx hardhat run scripts/checkState.ts --network sepolia
```

Token bakiyeleri, ETH bakiyeleri, paymaster depozitosu ve hesabın nonce'unu
doğrudan zincirden okuyup raporlar.
