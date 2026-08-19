import { useCallback, useEffect, useState } from "react";
import { ethers } from "ethers";
import {
  ACCOUNT_SALT,
  SEPOLIA_CHAIN_ID,
  etherscanAddress,
  etherscanTx,
  factoryContract,
  shortAddress,
  tokenContract,
  type RelayerConfig,
} from "./lib/contracts";
import { buildTransferUserOp, signUserOp } from "./lib/userOp";
import { discoverWallets, legacyProvider, type DiscoveredWallet } from "./lib/wallets";

const RELAYER_URL = import.meta.env.VITE_RELAYER_URL ?? "http://localhost:3001";

interface AccountState {
  address: string;
  isDeployed: boolean;
  tokenBalance: bigint;
  ethBalance: bigint;
}

type Status =
  | { kind: "idle" }
  | { kind: "busy"; message: string }
  | { kind: "note"; message: string }
  | { kind: "error"; message: string }
  | { kind: "success"; txHash: string };

export default function App() {
  const [config, setConfig] = useState<RelayerConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const [ownerEth, setOwnerEth] = useState<bigint>(0n);
  const [account, setAccount] = useState<AccountState | null>(null);
  const [tokenMeta, setTokenMeta] = useState({ symbol: "TUSD", decimals: 6 });
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("25");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [mintAmount, setMintAmount] = useState("100");
  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  // Kullanıcının seçtiği cüzdan. Birden fazla eklenti kuruluysa
  // window.ethereum'a güvenmiyoruz — hangisinin kazandığı rastgeledir.
  const [selectedWallet, setSelectedWallet] = useState<DiscoveredWallet | null>(null);

  // Relayer'dan kontrat adreslerini al. Frontend hiçbir adresi kendi içinde
  // sabitlemiyor — tek kaynak deployments/sepolia.json, onu da relayer sunuyor.
  useEffect(() => {
    fetch(`${RELAYER_URL}/config`)
      .then((r) => (r.ok ? r.json() : r.json().then((e) => Promise.reject(new Error(e.error)))))
      .then(setConfig)
      .catch((e) =>
        setConfigError(
          `Relayer'a bağlanılamadı (${RELAYER_URL}). Ayrı bir terminalde "npm run relayer" çalıştırın. — ${e.message}`
        )
      );
  }, []);

  // Kurulu cüzdanları EIP-6963 ile keşfet (birden fazla eklenti bir arada olabilir).
  useEffect(() => {
    const stop = discoverWallets(setWallets);
    // Hiçbir cüzdan kendini duyurmadıysa eski yönteme düş.
    const timer = setTimeout(() => {
      setWallets((current) => {
        if (current.length > 0) return current;
        const legacy = legacyProvider();
        return legacy ? [legacy] : current;
      });
    }, 400);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, []);

  const provider = useCallback(() => {
    if (!selectedWallet) throw new Error("Önce bir cüzdan seçin.");
    return new ethers.BrowserProvider(selectedWallet.provider);
  }, [selectedWallet]);

  /** Bağlı cüzdanın akıllı hesabını ve bakiyeleri zincirden tazeler. */
  const refresh = useCallback(
    async (ownerAddress: string, cfg: RelayerConfig) => {
      const p = provider();
      const factory = factoryContract(cfg.accountFactory, p);
      const accountAddress: string = await factory.computeAccountAddress(ownerAddress, ACCOUNT_SALT);
      const token = tokenContract(cfg.testToken, p);

      const [code, tokenBalance, ethBalance, ownerBalance, decimals, symbol] = await Promise.all([
        p.getCode(accountAddress),
        token.balanceOf(accountAddress),
        p.getBalance(accountAddress),
        p.getBalance(ownerAddress),
        token.decimals(),
        token.symbol(),
      ]);

      setTokenMeta({ symbol, decimals: Number(decimals) });
      setOwnerEth(ownerBalance);
      setAccount({ address: accountAddress, isDeployed: code !== "0x", tokenBalance, ethBalance });

      // Sponsor depozitosunu da tazele.
      fetch(`${RELAYER_URL}/config`)
        .then((r) => r.json())
        .then(setConfig)
        .catch(() => {});
    },
    [provider]
  );

  async function connect(wallet: DiscoveredWallet) {
    try {
      setSelectedWallet(wallet);
      setStatus({ kind: "busy", message: `${wallet.info.name} bağlanıyor…` });

      let p = new ethers.BrowserProvider(wallet.provider);
      const accounts: string[] = await p.send("eth_requestAccounts", []);
      const net = await p.getNetwork();
      if (Number(net.chainId) !== SEPOLIA_CHAIN_ID) {
        // Cüzdanı Sepolia'ya geçmeye davet et.
        await p.send("wallet_switchEthereumChain", [{ chainId: "0xaa36a7" }]);
        // Provider ağ bilgisini ilk bağlantıda önbelleğe alıyor. Ağ değiştikten
        // sonra eskisini kullanmaya devam edersek her çağrı
        // "network changed: 1 => 11155111" hatasıyla düşer. Bu yüzden geçişten
        // sonra provider'ı sıfırdan kuruyoruz.
        p = new ethers.BrowserProvider(wallet.provider);
      }
      const ownerAddress = ethers.getAddress(accounts[0]);
      setOwner(ownerAddress);
      if (config) {
        // refresh() seçili cüzdanı okuyor; state güncellemesi bu render'da
        // henüz görünmediği için provider'ı burada elle veriyoruz.
        const factory = factoryContract(config.accountFactory, p);
        const accountAddress: string = await factory.computeAccountAddress(ownerAddress, ACCOUNT_SALT);
        const token = tokenContract(config.testToken, p);
        const [code, tokenBalance, ethBalance, ownerBalance, decimals, symbol] = await Promise.all([
          p.getCode(accountAddress),
          token.balanceOf(accountAddress),
          p.getBalance(accountAddress),
          p.getBalance(ownerAddress),
          token.decimals(),
          token.symbol(),
        ]);
        setTokenMeta({ symbol, decimals: Number(decimals) });
        setOwnerEth(ownerBalance);
        setAccount({ address: accountAddress, isDeployed: code !== "0x", tokenBalance, ethBalance });
      }
      setStatus({ kind: "idle" });
    } catch (e: any) {
      setSelectedWallet(null);
      setStatus({ kind: "error", message: e.shortMessage ?? e.message });
    }
  }

  // Kullanıcı cüzdanda hesap değiştirirse takip et — window.ethereum'a değil,
  // seçtiği cüzdanın kendi provider'ına bağlanıyoruz.
  useEffect(() => {
    const eth = selectedWallet?.provider;
    if (!eth?.on) return;
    const onAccountsChanged = (accs: string[]) => {
      if (accs.length === 0) {
        setOwner(null);
        setAccount(null);
      } else if (config) {
        const a = ethers.getAddress(accs[0]);
        setOwner(a);
        refresh(a, config).catch(() => {});
      }
    };
    // Kullanıcı cüzdandan ağ değiştirirse uyar. Provider ağ bilgisini
    // önbelleğe aldığı için yanlış ağda okuma yapmak yerine durumu bildiriyoruz.
    const onChainChanged = (chainIdHex: string) => {
      const id = Number(chainIdHex);
      if (id === SEPOLIA_CHAIN_ID) {
        setStatus({ kind: "idle" });
        if (owner && config) refresh(owner, config).catch(() => {});
      } else {
        setStatus({ kind: "error", message: "Cüzdanınız Sepolia dışında bir ağda. Sepolia'ya geçin." });
      }
    };

    eth.on("accountsChanged", onAccountsChanged);
    eth.on("chainChanged", onChainChanged);
    return () => {
      eth.removeListener?.("accountsChanged", onAccountsChanged);
      eth.removeListener?.("chainChanged", onChainChanged);
    };
  }, [config, refresh, selectedWallet, owner]);

  async function sendSponsored() {
    if (!config || !owner || !account) return;
    try {
      if (!ethers.isAddress(recipient)) throw new Error("Geçerli bir alıcı adresi girin.");
      const value = ethers.parseUnits(amount || "0", tokenMeta.decimals);
      if (value <= 0n) throw new Error("Miktar sıfırdan büyük olmalı.");
      if (value > account.tokenBalance) throw new Error("Hesabın bakiyesi yetersiz.");

      const p = provider();
      const signer = await p.getSigner();

      setStatus({ kind: "busy", message: "UserOperation hazırlanıyor…" });
      const unsigned = await buildTransferUserOp({
        provider: p,
        ownerAddress: owner,
        accountAddress: account.address,
        isDeployed: account.isDeployed,
        factoryAddress: config.accountFactory,
        tokenAddress: config.testToken,
        paymasterAddress: config.paymaster,
        entryPointAddress: config.entryPoint,
        recipient,
        amount: value,
      });

      setStatus({ kind: "busy", message: "MetaMask'te imzalayın — bu bir işlem değil, gas ücreti yok." });
      const signed = await signUserOp(unsigned, signer, p, config.entryPoint);

      setStatus({ kind: "busy", message: "Relayer zincire iletiyor…" });
      const res = await fetch(`${RELAYER_URL}/relay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userOp: signed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Relayer hatası");

      setStatus({ kind: "success", txHash: data.txHash });
      await refresh(owner, config);
    } catch (e: any) {
      setStatus({ kind: "error", message: e.shortMessage ?? e.reason ?? e.message });
    }
  }

  /**
   * Demo musluğu: hesaba test tokeni bastırır.
   *
   * Basma yetkisi kontrat sahibinde olduğu için tarayıcı bunu doğrudan
   * yapamaz — istek relayer'a gidiyor, o da kontrat sahibi anahtarıyla basıyor.
   */
  async function mintTokens() {
    if (!config || !owner || !account) return;
    try {
      setStatus({ kind: "busy", message: `${mintAmount} ${tokenMeta.symbol} basılıyor…` });
      const res = await fetch(`${RELAYER_URL}/mint`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: account.address, amount: Number(mintAmount) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Mint hatası");

      setStatus({ kind: "busy", message: "Bakiye tazeleniyor…" });
      await refresh(owner, config);
      setStatus({ kind: "note", message: `${mintAmount} ${tokenMeta.symbol} hesabınıza basıldı.` });
    } catch (e: any) {
      setStatus({ kind: "error", message: e.message });
    }
  }

  /** Zincirdeki güncel durumu yeniden okur. */
  async function refreshNow() {
    if (!owner || !config) return;
    try {
      setStatus({ kind: "busy", message: "Tazeleniyor…" });
      await refresh(owner, config);
      setStatus({ kind: "idle" });
    } catch (e: any) {
      setStatus({ kind: "error", message: e.shortMessage ?? e.message });
    }
  }

  /** Bağlantıyı keser ve cüzdan seçim ekranına döner. */
  function disconnect() {
    setOwner(null);
    setAccount(null);
    setSelectedWallet(null);
    setStatus({ kind: "idle" });
  }

  /**
   * Cüzdanın hesap seçme penceresini açar.
   *
   * dApp'ler cüzdandaki aktif hesabı kendisi değiştiremez; sadece kullanıcıya
   * "izinleri yeniden seç" diyebilir. Cüzdan da hesap listesini gösterir.
   */
  async function switchAccount() {
    if (!selectedWallet) return;
    try {
      const p = new ethers.BrowserProvider(selectedWallet.provider);
      await p.send("wallet_requestPermissions", [{ eth_accounts: {} }]);
      const accounts: string[] = await p.send("eth_requestAccounts", []);
      const a = ethers.getAddress(accounts[0]);
      setOwner(a);
      if (config) await refresh(a, config);
    } catch (e: any) {
      // Kullanıcı pencereyi kapattıysa sessizce geç.
      if (e?.code !== 4001) setStatus({ kind: "error", message: e.shortMessage ?? e.message });
    }
  }

  const fmtToken = (v: bigint) => `${ethers.formatUnits(v, tokenMeta.decimals)} ${tokenMeta.symbol}`;
  const fmtEth = (v: bigint) => `${Number(ethers.formatEther(v)).toFixed(6)} ETH`;
  const busy = status.kind === "busy";

  return (
    <div className="page">
      <header>
        <h1>ERC-4337 Sponsorlu Transfer</h1>
        <p className="sub">
          Cüzdanınızda <strong>hiç ETH olmadan</strong> token gönderin. Gas ücretini sponsor öder.
        </p>
      </header>

      {configError && <div className="banner error">{configError}</div>}

      {!owner ? (
        <section className="card">
          <p className="muted center">
            {wallets.length > 1 ? "Bağlanmak istediğiniz cüzdanı seçin." : "Başlamak için cüzdanınızı bağlayın."}
          </p>

          {wallets.length === 0 ? (
            <p className="muted small center">
              Tarayıcıda cüzdan eklentisi bulunamadı. MetaMask veya benzeri bir eklenti kurun.
            </p>
          ) : (
            <div className="wallet-list">
              {wallets.map((w) => (
                <button key={w.info.uuid} className="wallet" onClick={() => connect(w)} disabled={!config || busy}>
                  {w.info.icon && <img src={w.info.icon} alt="" width={24} height={24} />}
                  <span>{w.info.name}</span>
                </button>
              ))}
            </div>
          )}

          {wallets.length > 1 && (
            <p className="muted small">
              Birden fazla cüzdan eklentisi kurulu. EIP-6963 sayesinde hangisini kullanacağınızı
              seçebiliyorsunuz — aksi halde eklentiler birbirini ezerdi.
            </p>
          )}
          {!config && !configError && <p className="muted small center">Relayer'a bağlanılıyor…</p>}
        </section>
      ) : (
        <>
          <section className="card">
            <div className="row">
              <span className="label">
                Bağlı cüzdan{selectedWallet ? ` (${selectedWallet.info.name})` : ""} — owner
              </span>
              <a href={etherscanAddress(owner)} target="_blank" rel="noreferrer" className="mono">
                {shortAddress(owner)}
              </a>
            </div>
            <div className="actions">
              <button className="ghost" onClick={refreshNow} disabled={busy}>
                Tazele
              </button>
              <button className="ghost" onClick={switchAccount} disabled={busy}>
                Hesap değiştir
              </button>
              <button className="ghost" onClick={disconnect} disabled={busy}>
                Bağlantıyı kes
              </button>
            </div>
            <div className="row highlight">
              <span className="label">Cüzdanınızın ETH bakiyesi</span>
              <span className="mono proof">{fmtEth(ownerEth)}</span>
            </div>
            <p className="muted small">
              Bu değer işlemden sonra da değişmeyecek — gas'ı siz ödemiyorsunuz. Kanıt bu satırda.
            </p>
          </section>

          {account && (
            <section className="card">
              <div className="row">
                <span className="label">Akıllı hesabınız</span>
                <a href={etherscanAddress(account.address)} target="_blank" rel="noreferrer" className="mono">
                  {shortAddress(account.address)}
                </a>
              </div>
              <div className="row">
                <span className="label">Durum</span>
                <span className={account.isDeployed ? "pill ok" : "pill pending"}>
                  {account.isDeployed ? "deploy edildi" : "henüz deploy edilmedi"}
                </span>
              </div>
              <div className="row">
                <span className="label">Token bakiyesi</span>
                <span className="mono">{fmtToken(account.tokenBalance)}</span>
              </div>
              {!account.isDeployed && (
                <p className="muted small">
                  Hesap zincirde henüz yok — adresi önceden hesaplandı. İlk gönderiminizde hesap
                  <strong> aynı işlem içinde</strong> oluşturulacak, bedelini yine sponsor ödeyecek.
                </p>
              )}
              <div className="mint-row">
                <input
                  className="mint-input"
                  value={mintAmount}
                  onChange={(e) => setMintAmount(e.target.value)}
                  inputMode="decimal"
                  aria-label="Basılacak token miktarı"
                />
                <button className="ghost" onClick={mintTokens} disabled={busy}>
                  Token bas
                </button>
              </div>
              <p className="muted small">
                Test musluğu — hesabınıza {tokenMeta.symbol} basar. Gerçek bir üründe böyle bir
                düğme olmaz; token basma yetkisi dışarı açılmaz.
              </p>
            </section>
          )}

          <section className="card">
            <h2>Transfer</h2>
            <label>
              Alıcı adresi
              <input
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder="0x…"
                spellCheck={false}
              />
            </label>
            <label>
              Miktar ({tokenMeta.symbol})
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
            </label>
            <button
              className="primary"
              onClick={sendSponsored}
              disabled={busy || !account || account.tokenBalance === 0n}
            >
              {busy ? "İşleniyor…" : "Sponsorlu Gönder"}
            </button>
          </section>

          {status.kind === "busy" && <div className="banner info">{status.message}</div>}
          {status.kind === "note" && <div className="banner ok">{status.message}</div>}
          {status.kind === "error" && <div className="banner error">{status.message}</div>}
          {status.kind === "success" && (
            <div className="banner ok">
              <strong>Transfer başarılı.</strong> Cüzdanınızdan hiç ETH çıkmadı.
              <br />
              <a href={etherscanTx(status.txHash)} target="_blank" rel="noreferrer">
                Etherscan'de görüntüle →
              </a>
            </div>
          )}

          {config && (
            <section className="card sponsor">
              <h2>Sponsor durumu</h2>
              <div className="row">
                <span className="label">Paymaster depozitosu</span>
                <span className="mono">{fmtEth(BigInt(config.paymasterDeposit))}</span>
              </div>
              <div className="row">
                <span className="label">Relayer</span>
                <a href={etherscanAddress(config.relayerAddress)} target="_blank" rel="noreferrer" className="mono">
                  {shortAddress(config.relayerAddress)}
                </a>
              </div>
              <p className="muted small">
                Gas, paymaster'ın EntryPoint'teki depozitosundan düşer. İşlem sonrası bu rakamın
                azaldığını göreceksiniz.
              </p>
            </section>
          )}
        </>
      )}
    </div>
  );
}

declare global {
  interface Window {
    ethereum?: any;
  }
}
