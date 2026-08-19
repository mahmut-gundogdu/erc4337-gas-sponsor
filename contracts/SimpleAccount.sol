// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import "@account-abstraction/contracts/core/BaseAccount.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import "@openzeppelin/contracts/proxy/utils/Initializable.sol";

/**
 * @title SimpleAccount
 * @notice ERC-4337 (EntryPoint v0.6) uyumlu minimal akıllı kontrat cüzdanı.
 *
 * @dev Bu "A cüzdanı"dır. Kritik nokta: bu kontratın kendi ETH'i yoktur ve
 *      olmasına da gerek yoktur. Sahibi (owner EOA) sadece bir UserOperation
 *      imzalar; işlemi zincire gönderen relayer'dır, gas faturasını ise
 *      Paymaster üstlenir.
 *
 *      Akış:
 *        owner EOA imzalar
 *            -> relayer, EntryPoint.handleOps() çağırır
 *            -> EntryPoint bu kontratın validateUserOp'unu çağırır (imza kontrolü)
 *            -> EntryPoint bu kontratın execute'unu çağırır (asıl iş)
 *
 *      Owner, constructor yerine `initialize()` ile ayarlanır. Sebebi:
 *      `SimpleAccountFactory`, her kullanıcı için bu kontratın TAM koduna
 *      sahip yeni bir kopya deploy etmek yerine, `Clones.sol` (EIP-1167)
 *      ile 45 byte'lık ucuz bir "proxy" deploy ediyor. Proxy'ler constructor
 *      ÇALIŞTIRMAZ — sadece implementation'ın çalışma zamanı koduna
 *      `delegatecall` yapar. Bu yüzden owner'ı constructor'da değil, deploy
 *      sonrası çağrılan `initialize()` içinde ayarlıyoruz. `Initializable`,
 *      bu fonksiyonun yalnızca BİR kez çağrılabilmesini garanti eder.
 */
contract SimpleAccount is BaseAccount, Initializable {
    using ECDSA for bytes32;

    /// @notice UserOperation'ları imzalamaya yetkili EOA.
    address public owner;

    /// @dev EntryPoint adresi deploy anında sabitlenir (gas tasarrufu + güvenlik).
    ///      Immutable değerler kontratın ÇALIŞMA ZAMANI koduna gömülür; proxy'ler
    ///      bu kodu delegatecall ile çalıştırdığı için EntryPoint adresi tüm
    ///      proxy'ler arasında doğru şekilde paylaşılır — ayrı storage gerekmez.
    IEntryPoint private immutable _entryPoint;

    event SimpleAccountInitialized(IEntryPoint indexed entryPoint, address indexed owner);

    /// @dev Implementation kontratının (proxy'lerin arkasındaki "tarif kitabı")
    ///      kendisinin yanlışlıkla/kötü niyetle initialize edilmesini engeller.
    constructor(IEntryPoint anEntryPoint) {
        _entryPoint = anEntryPoint;
        _disableInitializers();
    }

    /// @notice Deploy sonrası bir kez çağrılır — sahibi ayarlar.
    /// @dev Doğrudan deploy edilen hesaplarda deploy'dan hemen sonra,
    ///      proxy/factory akışında ise Factory tarafından çağrılır.
    function initialize(address anOwner) public initializer {
        owner = anOwner;
        emit SimpleAccountInitialized(_entryPoint, anOwner);
    }

    /// @notice Kontrat ETH kabul edebilsin (zorunlu değil ama pratik).
    receive() external payable {}

    /// @inheritdoc BaseAccount
    function entryPoint() public view virtual override returns (IEntryPoint) {
        return _entryPoint;
    }

    /**
     * @notice Tek bir çağrıyı çalıştırır. Demoda TestToken.transfer(B, amount) için kullanılır.
     * @dev Yalnızca EntryPoint (sponsorlu akış) veya owner (doğrudan acil kullanım)
     *      çağırabilir. Bu kısıt olmadan herkes cüzdanın parasını harcayabilirdi.
     */
    function execute(address dest, uint256 value, bytes calldata func) external {
        _requireFromEntryPointOrOwner();
        _call(dest, value, func);
    }

    /**
     * @notice Birden fazla çağrıyı tek UserOperation içinde çalıştırır (batch).
     * @dev Bonus özellik; ana demo tek çağrı kullanır.
     */
    function executeBatch(address[] calldata dest, bytes[] calldata func) external {
        _requireFromEntryPointOrOwner();
        require(dest.length == func.length, "SimpleAccount: wrong array lengths");
        for (uint256 i = 0; i < dest.length; i++) {
            _call(dest[i], 0, func[i]);
        }
    }

    /**
     * @dev ERC-4337 imza doğrulaması.
     *      Dönen değer 0 ise imza geçerli, SIG_VALIDATION_FAILED (1) ise geçersizdir.
     *      Burada revert ETMİYORUZ; standart, geçersiz imzada 1 dönülmesini ister ki
     *      EntryPoint operasyonu düzgünce reddedebilsin.
     *
     *      Nonce'u bilerek doğrulamıyoruz: EntryPoint'in NonceManager'ı zaten
     *      tekrar oynatma (replay) korumasını sağlıyor. BaseAccount._validateNonce
     *      varsayılan (boş) haliyle bırakıldı — standart davranış budur.
     */
    function _validateSignature(UserOperation calldata userOp, bytes32 userOpHash)
        internal
        view
        override
        returns (uint256 validationData)
    {
        bytes32 ethSignedHash = userOpHash.toEthSignedMessageHash();
        if (owner != ethSignedHash.recover(userOp.signature)) {
            return SIG_VALIDATION_FAILED;
        }
        return 0;
    }

    function _requireFromEntryPointOrOwner() internal view {
        require(
            msg.sender == address(entryPoint()) || msg.sender == owner,
            "SimpleAccount: not Owner or EntryPoint"
        );
    }

    function _call(address target, uint256 value, bytes memory data) internal {
        (bool success, bytes memory result) = target.call{value: value}(data);
        if (!success) {
            // Hedef kontratın revert sebebini aynen yukarı taşı — hata ayıklamayı kolaylaştırır.
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }
}
