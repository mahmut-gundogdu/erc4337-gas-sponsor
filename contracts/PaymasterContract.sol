// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import "@account-abstraction/contracts/core/BasePaymaster.sol";

/**
 * @title PaymasterContract
 * @notice Gas ücretini üstlenen sponsor kontratı (ERC-4337 EntryPoint v0.6).
 *
 * @dev Para akışı — mülakatta en çok sorulan nokta:
 *
 *        X (sponsor EOA)
 *              |  deposit()  -> EntryPoint.depositTo(paymaster)
 *              v
 *        EntryPoint'te tutulan depozito
 *              |
 *              v  sponsorlu her UserOperation'da buradan düşülür
 *
 *      Yani işlem anında X'in *cüzdan bakiyesi* değişmez; X'in daha önce
 *      yatırdığı **depozito** azalır. Kanıt olarak EntryPoint.balanceOf(paymaster)
 *      değerinin işlem öncesi/sonrası farkına bakılır.
 *
 *      Yetkilendirme: whitelist olmasaydı herkes bu paymaster'ı kullanıp X'in
 *      depozitosunu boşaltabilirdi. Bu yüzden yalnızca izin verilen hesaplar
 *      sponsorlanır.
 */
contract PaymasterContract is BasePaymaster {
    /// @notice Gas'ı sponsorlanacak hesaplar (SimpleAccount adresleri).
    mapping(address => bool) public sponsoredAccounts;

    /// @notice Tek bir operasyon için üstlenilecek azami gas maliyeti (wei). 0 = sınırsız.
    uint256 public maxCostPerOperation;

    /// @notice Operasyon sonrası depozitonun altına düşmemesi gereken rezerv (wei). 0 = rezerv yok.
    uint256 public minDepositReserve;

    /// @notice Bu paymaster'ın bugüne kadar üstlendiği toplam gas maliyeti (wei).
    uint256 public totalGasSponsored;

    event AccountSponsorshipUpdated(address indexed account, bool allowed);
    event MaxCostPerOperationUpdated(uint256 maxCost);
    event MinDepositReserveUpdated(uint256 reserve);

    /// @notice Bir operasyonun gerçek maliyeti kesinleştiğinde yayılır — sponsorluğun on-chain kanıtı.
    event GasSponsored(address indexed account, uint256 actualGasCost);

    constructor(IEntryPoint anEntryPoint) BasePaymaster(anEntryPoint) {}

    /**
     * @notice Bir hesabın sponsorluk iznini açar/kapatır.
     * @dev Sadece sponsor (owner) çağırabilir.
     */
    function setSponsoredAccount(address account, bool allowed) external onlyOwner {
        sponsoredAccounts[account] = allowed;
        emit AccountSponsorshipUpdated(account, allowed);
    }

    /**
     * @notice Operasyon başına harcama tavanını ayarlar (0 = sınırsız).
     * @dev Tek bir pahalı operasyonun depozitoyu tüketmesini engeller.
     */
    function setMaxCostPerOperation(uint256 maxCost) external onlyOwner {
        maxCostPerOperation = maxCost;
        emit MaxCostPerOperationUpdated(maxCost);
    }

    /**
     * @notice Sponsorun korumak istediği asgari depozito rezervini ayarlar (0 = rezerv yok).
     * @dev Depozito bu seviyenin altına inecekse operasyon sponsorlanmaz.
     */
    function setMinDepositReserve(uint256 reserve) external onlyOwner {
        minDepositReserve = reserve;
        emit MinDepositReserveUpdated(reserve);
    }

    /**
     * @dev EntryPoint, doğrulama aşamasında bunu çağırıp "bu operasyonun parasını
     *      ödüyor musun?" diye sorar.
     *
     *      Üç kontrol yapılır:
     *        1. Gönderen hesap sponsorluk listesinde mi?
     *        2. Operasyonun azami maliyeti tavanı aşıyor mu?
     *        3. Sponsorun depozitosu, bu operasyondan sonra rezervin altına iniyor mu?
     *
     *      (3) hakkında önemli bir sıralama detayı: EntryPoint bu fonksiyonu
     *      çağırmadan ÖNCE `maxCost` kadarını depozitodan düşer (yetersizse
     *      "AA31 paymaster deposit too low" ile durur — EntryPoint.sol:448).
     *      Yani buradaki `getDeposit()` zaten düşülmüş bakiyeyi verir.
     *      Bu yüzden `getDeposit() >= maxCost` yazmak yanlış olurdu; sessizce
     *      iki katı depozito talep etmiş olurduk. Doğru kontrol, kalan bakiyeyi
     *      sponsorun belirlediği rezervle karşılaştırmaktır.
     *
     * @return context postOp'a taşınacak veri — sponsorlanan hesabın adresi.
     * @return validationData 0 = geçerli, zaman aralığı kısıtı yok.
     */
    function _validatePaymasterUserOp(UserOperation calldata userOp, bytes32 /* userOpHash */, uint256 maxCost)
        internal
        view
        override
        returns (bytes memory context, uint256 validationData)
    {
        address account = userOp.sender;

        require(sponsoredAccounts[account], "PaymasterContract: account not sponsored");

        if (maxCostPerOperation != 0) {
            require(maxCost <= maxCostPerOperation, "PaymasterContract: cost exceeds per-op limit");
        }

        if (minDepositReserve != 0) {
            require(getDeposit() >= minDepositReserve, "PaymasterContract: deposit below reserve");
        }

        return (abi.encode(account), 0);
    }

    /**
     * @dev Operasyon bittikten sonra, gerçek gas maliyeti belli olduğunda EntryPoint çağırır.
     *      Burada sadece muhasebe tutup olay yayıyoruz — revert etmiyoruz, çünkü
     *      bu aşamada revert etmek operasyonu geri alır.
     */
    function _postOp(PostOpMode /* mode */, bytes calldata context, uint256 actualGasCost) internal override {
        address account = abi.decode(context, (address));
        totalGasSponsored += actualGasCost;
        emit GasSponsored(account, actualGasCost);
    }
}
