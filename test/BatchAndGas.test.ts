import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";

import { buildUserOp, signUserOp, DEFAULT_GAS_LIMITS } from "../scripts/lib/userOp";
import { estimateUserOpGas } from "../scripts/lib/gas";

const TOKEN_DECIMALS = 6n;
const ONE_TOKEN = 10n ** TOKEN_DECIMALS;
const INITIAL_MINT = 1_000n * ONE_TOKEN;
const SPONSOR_DEPOSIT = ethers.parseEther("1");

/**
 * Bonus özelliklerin testleri:
 *
 *   1. Batch — birden fazla çağrı tek UserOperation içinde.
 *   2. Dinamik gas tahmini — limitler ölçülerek belirlendiğinde hem işlem
 *      geçmeli hem de sabit limitlerden daha az ön ödeme bloke edilmeli.
 */
describe("Bonus — batch işlemler ve dinamik gas tahmini", () => {
  async function deployFixture() {
    const [deployer, sponsorX, relayer] = await ethers.getSigners();
    const ownerA = ethers.Wallet.createRandom().connect(ethers.provider);

    const entryPoint = await (await ethers.getContractFactory("EntryPoint")).deploy();
    const entryPointAddress = await entryPoint.getAddress();

    const token = await (await ethers.getContractFactory("TestToken", deployer)).deploy();
    const accountFactory = await (
      await ethers.getContractFactory("SimpleAccountFactory", deployer)
    ).deploy(entryPointAddress);

    const accountAAddress = await accountFactory.computeAccountAddress(ownerA.address, 0n);
    await accountFactory.createAccount(ownerA.address, 0n);
    const accountA = await ethers.getContractAt("SimpleAccount", accountAAddress);

    const paymaster = await (
      await ethers.getContractFactory("PaymasterContract", sponsorX)
    ).deploy(entryPointAddress);
    await paymaster.connect(sponsorX).setSponsoredAccount(accountAAddress, true);
    await paymaster.connect(sponsorX).deposit({ value: SPONSOR_DEPOSIT });

    await token.connect(deployer).mint(accountAAddress, INITIAL_MINT);

    return { entryPoint, entryPointAddress, token, accountFactory, accountA, paymaster, deployer, sponsorX, relayer, ownerA };
  }

  type Ctx = Awaited<ReturnType<typeof deployFixture>>;

  /** Verilen callData'yı sponsorlu bir UserOperation olarak zincire gönderir. */
  async function sendSponsoredOp(ctx: Ctx, callData: string, dynamicGas: boolean) {
    const sender = await ctx.accountA.getAddress();
    const feeData = await ethers.provider.getFeeData();

    const gasLimits = dynamicGas
      ? await estimateUserOpGas({ entryPoint: ctx.entryPointAddress, sender, callData })
      : DEFAULT_GAS_LIMITS;

    const unsignedOp = buildUserOp({
      sender,
      nonce: await ctx.entryPoint.getNonce(sender, 0),
      callData,
      paymaster: await ctx.paymaster.getAddress(),
      maxFeePerGas: feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei"),
      maxPriorityFeePerGas: feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei"),
      gasLimits,
    });

    const userOp = await signUserOp(unsignedOp, ctx.ownerA as unknown as ethers.Signer, {
      getUserOpHash: (op) => ctx.entryPoint.getUserOpHash(op as never),
    });

    const depositBefore = await ctx.entryPoint.balanceOf(await ctx.paymaster.getAddress());
    const tx = await ctx.entryPoint
      .connect(ctx.relayer)
      .handleOps([userOp as never], await ctx.relayer.getAddress());
    const receipt = await tx.wait();
    const depositAfter = await ctx.entryPoint.balanceOf(await ctx.paymaster.getAddress());

    // Ödenen gas MİKTARI (wei değil): blokların base fee'si değiştiğinde bile
    // iki senaryoyu adil karşılaştırabilmek için olaydan okunur.
    const event = receipt!.logs
      .map((log) => {
        try {
          return ctx.entryPoint.interface.parseLog({ topics: [...log.topics], data: log.data });
        } catch {
          return null;
        }
      })
      .find((parsed) => parsed?.name === "UserOperationEvent");

    return {
      gasLimits,
      sponsorCost: depositBefore - depositAfter,
      actualGasUsed: event!.args.actualGasUsed as bigint,
    };
  }

  /** N alıcıya transfer eden tek bir executeBatch çağrısı üretir. */
  async function encodeBatchTransfers(ctx: Ctx, recipients: string[], amount: bigint) {
    const tokenAddress = await ctx.token.getAddress();
    return ctx.accountA.interface.encodeFunctionData("executeBatch", [
      recipients.map(() => tokenAddress),
      recipients.map((to) => ctx.token.interface.encodeFunctionData("transfer", [to, amount])),
    ]);
  }

  describe("Batch operations", () => {
    it("tek UserOperation ile üç alıcıya transfer eder, gas'ı sponsor öder", async () => {
      const ctx = await loadFixture(deployFixture);
      const recipients = [1, 2, 3].map(() => ethers.Wallet.createRandom().address);
      const amount = 5n * ONE_TOKEN;

      const callData = await encodeBatchTransfers(ctx, recipients, amount);
      const { sponsorCost } = await sendSponsoredOp(ctx, callData, true);

      for (const recipient of recipients) {
        expect(await ctx.token.balanceOf(recipient)).to.equal(amount);
      }
      // A ve sahibi hiç ETH harcamadı; fatura sponsorun depozitosundan düştü.
      expect(await ethers.provider.getBalance(ctx.ownerA.address)).to.equal(0n);
      expect(await ethers.provider.getBalance(await ctx.accountA.getAddress())).to.equal(0n);
      expect(sponsorCost).to.be.greaterThan(0n);
    });

    it("üç transferi tek batch'te yapmak, üç ayrı operasyondan ucuzdur", async () => {
      const ctx = await loadFixture(deployFixture);
      const amount = 5n * ONE_TOKEN;
      const tokenAddress = await ctx.token.getAddress();

      let separateCost = 0n;
      for (let i = 0; i < 3; i++) {
        const recipient = ethers.Wallet.createRandom().address;
        const transferData = ctx.token.interface.encodeFunctionData("transfer", [recipient, amount]);
        const callData = ctx.accountA.interface.encodeFunctionData("execute", [tokenAddress, 0, transferData]);
        const { sponsorCost } = await sendSponsoredOp(ctx, callData, true);
        separateCost += sponsorCost;
      }

      const batchRecipients = [1, 2, 3].map(() => ethers.Wallet.createRandom().address);
      const batchCallData = await encodeBatchTransfers(ctx, batchRecipients, amount);
      const { sponsorCost: batchCost } = await sendSponsoredOp(ctx, batchCallData, true);

      console.log(`      → 3 ayrı operasyon: ${ethers.formatEther(separateCost)} ETH`);
      console.log(`      → 1 batch operasyon: ${ethers.formatEther(batchCost)} ETH`);
      expect(batchCost).to.be.lessThan(separateCost);
    });

    it("dizi uzunlukları uyuşmazsa reddeder", async () => {
      const ctx = await loadFixture(deployFixture);
      const tokenAddress = await ctx.token.getAddress();
      const transferData = ctx.token.interface.encodeFunctionData("transfer", [
        ethers.Wallet.createRandom().address,
        ONE_TOKEN,
      ]);

      // Owner doğrudan çağırabilir; erişim kontrolü değil, uzunluk kontrolü test ediliyor.
      await ctx.deployer.sendTransaction({ to: ctx.ownerA.address, value: ethers.parseEther("1") });
      await expect(
        ctx.accountA.connect(ctx.ownerA).executeBatch([tokenAddress, tokenAddress], [transferData])
      ).to.be.revertedWith("SimpleAccount: wrong array lengths");
    });

    it("executeBatch'i yabancıların çağırmasını engeller", async () => {
      const ctx = await loadFixture(deployFixture);
      await expect(
        ctx.accountA.connect(ctx.relayer).executeBatch([], [])
      ).to.be.revertedWith("SimpleAccount: not Owner or EntryPoint");
    });
  });

  describe("Dinamik gas tahmini", () => {
    it("sabit limitlerden daha düşük limit üretir ve işlem yine de geçer", async () => {
      const ctx = await loadFixture(deployFixture);
      const recipient = ethers.Wallet.createRandom().address;
      const amount = 25n * ONE_TOKEN;
      const transferData = ctx.token.interface.encodeFunctionData("transfer", [recipient, amount]);
      const callData = ctx.accountA.interface.encodeFunctionData("execute", [
        await ctx.token.getAddress(),
        0,
        transferData,
      ]);

      const { gasLimits } = await sendSponsoredOp(ctx, callData, true);

      expect(await ctx.token.balanceOf(recipient)).to.equal(amount);
      expect(gasLimits.callGasLimit).to.be.lessThan(DEFAULT_GAS_LIMITS.callGasLimit);
      expect(gasLimits.verificationGasLimit).to.be.lessThan(DEFAULT_GAS_LIMITS.verificationGasLimit);

      // Paymaster'lı operasyonda EntryPoint'in bloke ettiği ön ödeme:
      // callGasLimit + verificationGasLimit * 3 + preVerificationGas
      const prefundGas = (l: typeof gasLimits) => l.callGasLimit + l.verificationGasLimit * 3n + l.preVerificationGas;
      const saved = prefundGas(DEFAULT_GAS_LIMITS) - prefundGas(gasLimits);
      console.log(`      → bloke edilen ön ödeme ${saved} gas azaldı`);
      expect(saved).to.be.greaterThan(0n);
    });

    it("tahmin edilen limitler, sabit limitlere göre daha az gas faturalar", async () => {
      // Limitler bir TAVANDIR; asıl işi ucuzlatmazlar. Ama preVerificationGas
      // faturaya doğrudan eklendiği için ölçülmüş değer, sabit (şişik) değerden
      // daha az gas'ın sponsora yazılmasını sağlar.
      //
      // Karşılaştırma tek fixture içinde ve arka arkaya yapılır: iki ayrı
      // fixture'da blok base fee'si değişeceği için wei bazlı karşılaştırma
      // yanıltıcı olurdu.
      const ctx = await loadFixture(deployFixture);
      const encode = async () => {
        const transferData = ctx.token.interface.encodeFunctionData("transfer", [
          "0x000000000000000000000000000000000000dEaD",
          ONE_TOKEN,
        ]);
        return ctx.accountA.interface.encodeFunctionData("execute", [
          await ctx.token.getAddress(),
          0,
          transferData,
        ]);
      };

      // Isınma turu: hesabın ilk operasyonu, sıfırdan yazılan nonce ve depozito
      // slotları yüzünden her koşulda daha pahalıdır. Karşılaştırmayı bozmasın
      // diye ölçüm dışı bir operasyon çalıştırıyoruz.
      await sendSponsoredOp(ctx, await encode(), true);

      const dynamic = await sendSponsoredOp(ctx, await encode(), true);
      const fixed = await sendSponsoredOp(ctx, await encode(), false);

      console.log(`      → dinamik: ${dynamic.actualGasUsed} gas | sabit: ${fixed.actualGasUsed} gas`);
      expect(dynamic.actualGasUsed).to.be.lessThan(fixed.actualGasUsed);
    });
  });
});
