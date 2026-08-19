import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";

import { buildUserOp, signUserOp } from "../scripts/lib/userOp";

/**
 * ============================================================================
 *  Counterfactual Deployment — A'nın hesabı ÖNCEDEN yaratılmadan var olabilir mi?
 * ============================================================================
 *
 *  Bu dosya, sohbette tartışılan senaryoyu uçtan uca kanıtlıyor:
 *
 *    1. A'nın adresi, HİÇ zincire dokunmadan (ücretsiz, view çağrısıyla)
 *       hesaplanabilir.
 *    2. O adrese, kontrat henüz deploy edilmeden token gönderilebilir.
 *    3. A ilk kez para göndermek istediğinde, TEK bir sponsorlu işlemde
 *       hem kontratı deploy olur hem asıl transfer gerçekleşir — deploy
 *       maliyeti de dahil olmak üzere hepsi Paymaster'dan karşılanır.
 *    4. İkinci işlemde artık deploy maliyeti yok — daha ucuz.
 */
const TOKEN_DECIMALS = 6n;
const ONE_TOKEN = 10n ** TOKEN_DECIMALS;
const TRANSFER_AMOUNT = 25n * ONE_TOKEN;
const SPONSOR_DEPOSIT = ethers.parseEther("1");
const SALT = 0n;

describe("Counterfactual Deployment (Factory + EIP-1167 minimal proxy)", () => {
  async function deployFixture() {
    const [deployer, sponsorX, relayer, walletB] = await ethers.getSigners();
    const ownerA = ethers.Wallet.createRandom().connect(ethers.provider);

    const entryPoint = await (await ethers.getContractFactory("EntryPoint")).deploy();
    const entryPointAddress = await entryPoint.getAddress();

    const token = await (await ethers.getContractFactory("TestToken", deployer)).deploy();

    const factory = await (
      await ethers.getContractFactory("SimpleAccountFactory", deployer)
    ).deploy(entryPointAddress);

    const paymaster = await (
      await ethers.getContractFactory("PaymasterContract", sponsorX)
    ).deploy(entryPointAddress);
    await paymaster.connect(sponsorX).deposit({ value: SPONSOR_DEPOSIT });

    return { deployer, sponsorX, relayer, walletB, ownerA, entryPoint, entryPointAddress, token, factory, paymaster };
  }

  it("adres, kontrat deploy edilmeden hesaplanabilir ve token gönderilebilir", async () => {
    const { ownerA, token, factory } = await loadFixture(deployFixture);

    // 1) Adresi hesapla — bu bir view çağrısı, hiçbir işlem göndermez, gas harcamaz.
    const predictedAddress = await factory.computeAccountAddress(ownerA.address, SALT);

    // 2) Zincirde henüz hiçbir kod yok.
    expect(await ethers.provider.getCode(predictedAddress)).to.equal("0x");

    // 3) Buna rağmen bu adrese token gönderilebilir — Ethereum'da bir adrese
    //    token/ETH göndermek, o adreste kod olup olmadığını hiç sormaz.
    await token.mint(predictedAddress, 1000n * ONE_TOKEN);
    expect(await token.balanceOf(predictedAddress)).to.equal(1000n * ONE_TOKEN);

    // Hâlâ kod yok — token'lar "havada" bekliyor, kontrat hâlâ deploy edilmedi.
    expect(await ethers.provider.getCode(predictedAddress)).to.equal("0x");
  });

  it("ilk sponsorlu işlem, hesabı deploy eder VE transferi aynı anda yapar", async () => {
    const ctx = await loadFixture(deployFixture);
    const predictedAddress = await ctx.factory.computeAccountAddress(ctx.ownerA.address, SALT);

    // Paymaster, henüz DEPLOY EDİLMEMİŞ bu adresi önceden sponsorluk listesine alabilir —
    // çünkü adres zaten belli, sadece kod eksik.
    await ctx.paymaster.connect(ctx.sponsorX).setSponsoredAccount(predictedAddress, true);

    // Token'lar önceden bu adrese gönderildi (kontrat yokken).
    await ctx.token.mint(predictedAddress, 1000n * ONE_TOKEN);

    // initCode = [factory adresi][createAccount(owner, salt) çağrısı]
    // EntryPoint bunu görünce: "bu adreste kod yok, önce initCode'u çalıştır" der.
    const initCode = ethers.concat([
      await ctx.factory.getAddress(),
      ctx.factory.interface.encodeFunctionData("createAccount", [ctx.ownerA.address, SALT]),
    ]);

    const transferCallData = ctx.token.interface.encodeFunctionData("transfer", [ctx.walletB.address, TRANSFER_AMOUNT]);
    // SimpleAccount henüz deploy edilmedi ama ABI'sini biliyoruz — sadece calldata kodluyoruz, çağırmıyoruz.
    const simpleAccountInterface = (await ethers.getContractFactory("SimpleAccount")).interface;
    const callData = simpleAccountInterface.encodeFunctionData("execute", [
      await ctx.token.getAddress(),
      0,
      transferCallData,
    ]);

    const feeData = await ethers.provider.getFeeData();
    const unsignedOp = buildUserOp({
      sender: predictedAddress,
      nonce: await ctx.entryPoint.getNonce(predictedAddress, 0),
      callData,
      paymaster: await ctx.paymaster.getAddress(),
      maxFeePerGas: feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei"),
      maxPriorityFeePerGas: feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei"),
      // Sadece İLK işlemde dolu — hesap deploy olduktan sonra tekrar "0x" olacak.
      gasLimits: { verificationGasLimit: 500_000n },
    });
    const userOp = { ...unsignedOp, initCode };

    const signed = await signUserOp(userOp, ctx.ownerA, {
      getUserOpHash: (op) => ctx.entryPoint.getUserOpHash(op as never),
    });

    const depositBefore = await ctx.entryPoint.balanceOf(await ctx.paymaster.getAddress());

    // Relayer işlemi gönderiyor — A'nın hâlâ hiç ETH'i yok.
    const tx = await ctx.entryPoint
      .connect(ctx.relayer)
      .handleOps([signed as never], await ctx.relayer.getAddress());
    const receipt = await tx.wait();
    expect(receipt?.status).to.equal(1);

    // Şimdi kontrat GERÇEKTEN var.
    expect(await ethers.provider.getCode(predictedAddress)).to.not.equal("0x");

    const account = await ethers.getContractAt("SimpleAccount", predictedAddress);
    expect(await account.owner()).to.equal(ctx.ownerA.address);

    // Transfer de aynı işlemde gerçekleşti.
    expect(await ctx.token.balanceOf(ctx.walletB.address)).to.equal(TRANSFER_AMOUNT);
    expect(await ctx.token.balanceOf(predictedAddress)).to.equal(1000n * ONE_TOKEN - TRANSFER_AMOUNT);

    // A hâlâ hiç ETH harcamadı — deploy dahil, hepsi Paymaster'dan.
    expect(await ethers.provider.getBalance(predictedAddress)).to.equal(0n);
    expect(await ethers.provider.getBalance(ctx.ownerA.address)).to.equal(0n);

    const depositAfter = await ctx.entryPoint.balanceOf(await ctx.paymaster.getAddress());
    expect(depositAfter).to.be.lessThan(depositBefore);

    console.log(`      → İlk işlem (deploy + transfer) maliyeti: ${ethers.formatEther(depositBefore - depositAfter)} ETH`);
  });

  it("ikinci işlemde initCode boştur ve deploy maliyeti bir daha ödenmez", async () => {
    const ctx = await loadFixture(deployFixture);
    const predictedAddress = await ctx.factory.computeAccountAddress(ctx.ownerA.address, SALT);
    await ctx.paymaster.connect(ctx.sponsorX).setSponsoredAccount(predictedAddress, true);
    await ctx.token.mint(predictedAddress, 1000n * ONE_TOKEN);

    const simpleAccountInterface = (await ethers.getContractFactory("SimpleAccount")).interface;
    const feeData = await ethers.provider.getFeeData();
    const fees = {
      maxFeePerGas: feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei"),
      maxPriorityFeePerGas: feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei"),
    };

    async function sendTransfer(initCode: string) {
      const callData = simpleAccountInterface.encodeFunctionData("execute", [
        await ctx.token.getAddress(),
        0,
        ctx.token.interface.encodeFunctionData("transfer", [ctx.walletB.address, TRANSFER_AMOUNT]),
      ]);
      const unsignedOp = buildUserOp({
        sender: predictedAddress,
        nonce: await ctx.entryPoint.getNonce(predictedAddress, 0),
        callData,
        paymaster: await ctx.paymaster.getAddress(),
        ...fees,
        gasLimits: { verificationGasLimit: 500_000n },
      });
      const userOp = { ...unsignedOp, initCode };
      const signed = await signUserOp(userOp, ctx.ownerA, {
        getUserOpHash: (op) => ctx.entryPoint.getUserOpHash(op as never),
      });
      const depositBefore = await ctx.entryPoint.balanceOf(await ctx.paymaster.getAddress());
      const tx = await ctx.entryPoint.connect(ctx.relayer).handleOps([signed as never], await ctx.relayer.getAddress());
      const receipt = await tx.wait();
      const depositAfter = await ctx.entryPoint.balanceOf(await ctx.paymaster.getAddress());
      return { receipt, cost: depositBefore - depositAfter };
    }

    // İlk işlem: initCode dolu (deploy + transfer bir arada).
    const factoryAddress = await ctx.factory.getAddress();
    const initCode = ethers.concat([
      factoryAddress,
      ctx.factory.interface.encodeFunctionData("createAccount", [ctx.ownerA.address, SALT]),
    ]);
    const first = await sendTransfer(initCode);
    expect(first.receipt?.status).to.equal(1);

    // İkinci işlem: hesap ZATEN var, initCode tekrar "0x".
    const second = await sendTransfer("0x");
    expect(second.receipt?.status).to.equal(1);

    console.log(`      → 1. işlem (deploy+transfer): ${ethers.formatEther(first.cost)} ETH`);
    console.log(`      → 2. işlem (sadece transfer): ${ethers.formatEther(second.cost)} ETH`);

    // İkinci işlem, deploy maliyeti taşımadığı için daha ucuz olmalı.
    expect(second.cost).to.be.lessThan(first.cost);
  });

  it("aynı owner+salt için createAccount iki kez çağrılırsa revert etmez, aynı adresi döner", async () => {
    const { ownerA, factory } = await loadFixture(deployFixture);
    const predicted = await factory.computeAccountAddress(ownerA.address, SALT);

    await factory.createAccount(ownerA.address, SALT);
    expect(await ethers.provider.getCode(predicted)).to.not.equal("0x");

    // İkinci çağrı revert ETMEMELİ — EntryPoint bazen initCode'u "önlem amaçlı"
    // tekrar çalıştırabilir, bu yüzden idempotent olmak zorunda.
    await expect(factory.createAccount(ownerA.address, SALT)).to.not.be.reverted;
    const account = await factory.createAccount.staticCall(ownerA.address, SALT);
    expect(account).to.equal(predicted);
  });

  it("farklı owner'lar için aynı salt farklı adresler üretir (front-running koruması)", async () => {
    const { ownerA, factory } = await loadFixture(deployFixture);
    const [, , , , attacker] = await ethers.getSigners();

    const addressForOwnerA = await factory.computeAccountAddress(ownerA.address, SALT);
    const addressForAttacker = await factory.computeAccountAddress(attacker.address, SALT);

    // Aynı salt, ama owner farklı olduğu için adresler de farklı.
    // Yani attacker, A'nın adresini "kendi owner'ıyla" asla kapamaz.
    expect(addressForOwnerA).to.not.equal(addressForAttacker);
  });
});
