/**
 * EIP-6963 — Birden fazla cüzdan eklentisi arasından seçim.
 *
 * SORUN: Eskiden dApp'ler cüzdana `window.ethereum` üzerinden ulaşırdı. Ama
 * kullanıcıda birden fazla eklenti kuruluysa (MetaMask + Trust Wallet + Rabby…)
 * hepsi aynı değişkeni kapmaya çalışır. Hangisinin kazandığı rastgeledir;
 * kullanıcı MetaMask isterken Trust Wallet açılır.
 *
 * ÇÖZÜM: EIP-6963 standardı. Tek bir değişkeni paylaşmak yerine:
 *   1. Sayfa "eip6963:requestProvider" olayı yayınlar
 *   2. Kurulu her cüzdan "eip6963:announceProvider" ile kendini tanıtır
 *      (adı, ikonu ve kendi provider nesnesiyle)
 *   3. Sayfa hepsini toplayıp kullanıcıya seçtirir
 *
 * Böylece hiçbir cüzdan diğerini ezmez.
 */

export interface EIP6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

export interface DiscoveredWallet {
  info: EIP6963ProviderInfo;
  provider: any;
}

/**
 * Kurulu cüzdanları keşfeder.
 *
 * Cüzdanlar olaya anında cevap verir, ama eklentinin yüklenmesi biraz
 * sürebildiği için kısa bir süre dinlemeye devam ediyoruz.
 */
export function discoverWallets(onUpdate: (wallets: DiscoveredWallet[]) => void): () => void {
  const found = new Map<string, DiscoveredWallet>();

  const handler = (event: Event) => {
    const detail = (event as CustomEvent).detail as DiscoveredWallet;
    if (!detail?.info?.uuid) return;
    // Aynı cüzdan birden çok kez duyurabilir; uuid ile tekilleştiriyoruz.
    if (found.has(detail.info.uuid)) return;
    found.set(detail.info.uuid, detail);
    onUpdate([...found.values()]);
  };

  window.addEventListener("eip6963:announceProvider", handler);
  // Zaten yüklenmiş cüzdanların kendilerini duyurmasını iste.
  window.dispatchEvent(new Event("eip6963:requestProvider"));

  return () => window.removeEventListener("eip6963:announceProvider", handler);
}

/**
 * EIP-6963 desteklemeyen eski cüzdanlar için yedek yol.
 *
 * Hiçbir cüzdan kendini duyurmadıysa ama `window.ethereum` varsa, onu tek
 * seçenek olarak sunuyoruz.
 */
export function legacyProvider(): DiscoveredWallet | null {
  const eth = (window as any).ethereum;
  if (!eth) return null;
  return {
    info: {
      uuid: "legacy",
      name: eth.isMetaMask ? "MetaMask" : eth.isTrust ? "Trust Wallet" : "Tarayıcı cüzdanı",
      icon: "",
      rdns: "legacy",
    },
    provider: eth,
  };
}
