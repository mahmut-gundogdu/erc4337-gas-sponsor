// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import "@openzeppelin/contracts/proxy/Clones.sol";
import "@account-abstraction/contracts/interfaces/IEntryPoint.sol";

import "./SimpleAccount.sol";

/**
 * @title SimpleAccountFactory
 * @notice Yeni müşteriler için ucuz, deterministik `SimpleAccount` adresleri
 *         üretir ve (istenirse) deploy eder — "counterfactual deployment".
 *
 * @dev İki farklı şey birbirinden ayrılır:
 *
 *      1) computeAccountAddress(owner, salt) — SADECE HESAPLAMA, zincire hiçbir şey
 *         yazmaz, gas harcamaz. Bir müşteriye "cüzdan adresin bu" demek için
 *         milyonlarca kez çağrılabilir; maliyeti sıfırdır.
 *
 *      2) createAccount(owner, salt) — GERÇEK DEPLOY. Müşteri ilk kez bir
 *         işlem yapmak istediğinde, bu fonksiyon EntryPoint tarafından
 *         `initCode` üzerinden çağrılır ve kontratı zincire yazar. Gas'ı
 *         o UserOperation'ın parçası olarak Paymaster öder.
 *
 *      Deploy yöntemi olarak `Clones.sol` (EIP-1167 minimal proxy)
 *      kullanılır: her müşteri için TAM `SimpleAccount` kodu (binlerce byte)
 *      yerine, implementation'a `delegatecall` yapan sabit 45 byte'lık bir
 *      yönlendirici deploy edilir. Mantık (implementation) BİR KEZ deploy
 *      edilir ve tüm müşteriler arasında paylaşılır; her müşterinin kendi
 *      storage'ı (owner'ı) tamamen ayrı ve izoledir.
 *
 *      Resmi eth-infinitism örneği bunun yerine `ERC1967Proxy` +
 *      `UUPSUpgradeable` kullanır (implementation sonradan değiştirilebilir).
 *      Biz bilerek upgrade edilemez, daha basit `Clones.sol` kullanıyoruz —
 *      "implementation'ı kim, ne zaman değiştirebilir" sorusunu MVP
 *      kapsamından tamamen çıkarmak için.
 */
contract SimpleAccountFactory {
    /// @notice Tüm proxy'lerin delegatecall yaptığı, bir kez deploy edilen mantık kontratı.
    SimpleAccount public immutable accountImplementation;

    constructor(IEntryPoint entryPoint) {
        accountImplementation = new SimpleAccount(entryPoint);
    }

    /**
     * @notice Bir hesabı deploy eder (henüz yoksa) ve adresini döner.
     * @dev İdempotenttir: hesap zaten deploy edilmişse tekrar deploy etmeye
     *      ÇALIŞMAZ, mevcut adresi döner. Bu, `EntryPoint.getSenderAddress()`
     *      gibi yardımcıların hesap deploy olmadan ÖNCE de, olduktan SONRA da
     *      aynı şekilde çalışmasını sağlar — EntryPoint v0.6 bunu bekler.
     */
    function createAccount(address owner, uint256 salt) public returns (SimpleAccount) {
        address predicted = computeAccountAddress(owner, salt);
        if (predicted.code.length > 0) {
            return SimpleAccount(payable(predicted));
        }

        SimpleAccount account =
            SimpleAccount(payable(Clones.cloneDeterministic(address(accountImplementation), _salt(owner, salt))));
        account.initialize(owner);
        return account;
    }

    /**
     * @notice Bu owner+salt kombinasyonunun deploy edilecek adresini,
     *         DEPLOY ETMEDEN hesaplar. Ücretsizdir (view fonksiyonu).
     */
    function computeAccountAddress(address owner, uint256 salt) public view returns (address) {
        return Clones.predictDeterministicAddress(address(accountImplementation), _salt(owner, salt));
    }

    /**
     * @dev Gerçek CREATE2 salt'ını üretir: owner'ı salt'a karıştırır.
     *
     *      NEDEN gerekli: `Clones.sol`'un minimal proxy'leri sabit 45 byte'lık
     *      koddur, constructor argümanı TAŞIMAZ. Yani proxy'nin bytecode'u
     *      owner'a göre değişmez — sadece implementation adresi ve salt'a göre
     *      değişir. Eğer salt'ı ham haliyle kullansaydık, adres SADECE salt'a
     *      bağlı olurdu ve owner'dan bağımsız kalırdı. Bu durumda kötü niyetli
     *      biri, meşru bir kullanıcı henüz kullanmadan aynı salt için
     *      `createAccount(kendi_adresi, aynı_salt)` çağırıp o adresi KENDİ
     *      owner'ıyla kapabilirdi (front-running/adres kapma saldırısı) —
     *      `createAccount` herkese açık, izin gerektirmiyor.
     *
     *      Owner'ı salt'a hash'leyerek karıştırmak bunu imkansız kılar: adres
     *      artık (owner, salt) ikilisinin bir fonksiyonu. Farklı bir owner,
     *      otomatik olarak tamamen farklı bir adrese düşer — "sizin" adresinizi
     *      başka biri asla farklı bir owner'la alamaz.
     */
    function _salt(address owner, uint256 salt) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(owner, salt));
    }
}
