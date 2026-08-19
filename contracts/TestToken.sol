// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title TestToken
 * @notice Sponsorlu transfer demosunda taşınan basit ERC-20 token.
 * @dev USDC/USDT'yi taklit etmek için 6 decimals kullanır. Gerçek USDC yerine
 *      kendi token'ımızı deploy ediyoruz; böylece test cüzdanlarına serbestçe
 *      mint edebiliyoruz (Sepolia'daki gerçek USDC'yi mint edemezdik).
 */
contract TestToken is ERC20, Ownable {
    uint8 private constant DECIMALS = 6;

    constructor() ERC20("Test USD", "TUSD") {}

    /// @notice USDC/USDT ile aynı ondalık hassasiyet.
    function decimals() public pure override returns (uint8) {
        return DECIMALS;
    }

    /**
     * @notice Demo ve test kurulumu için token basar.
     * @dev Sadece deployer çağırabilir. Gerçek bir token'da böyle sınırsız bir
     *      mint fonksiyonu olmazdı; burada yalnızca test amaçlıdır.
     */
    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}
