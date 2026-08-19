// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

/**
 * @dev Bu dosya hiçbir yeni mantık içermez.
 *
 *      Amacı, eth-infinitism'in resmi EntryPoint v0.6 kontratını derleme
 *      kapsamına almaktır; böylece local testlerde onu deploy edebiliriz.
 *
 *      Sepolia'da bunu deploy ETMİYORUZ — orada zaten tüm ağlarda aynı adreste
 *      bulunan resmi EntryPoint v0.6 kullanılır:
 *      0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789
 */
import "@account-abstraction/contracts/core/EntryPoint.sol";
