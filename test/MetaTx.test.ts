import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

import { buildUserOp, signUserOp, requiredPrefund, type UserOperation } from "../scripts/lib/userOp";

const TOKEN_DECIMALS = 6n;
const ONE_TOKEN = 10n ** TOKEN_DECIMALS;
const TRANSFER_AMOUNT = 25n * ONE_TOKEN;
const INITIAL_MINT = 1_000n * ONE_TOKEN;
const SPONSOR_DEPOSIT = ethers.parseEther("1");

describe("ERC-4337 Sponsorlu Meta Transaction", () => {
  /**
   * Test kurulumu — görev tanımındaki oyuncular:
   *
   *   A  = SimpleAccount (akıllı kontrat cüzdanı), sahibi ownerA (EOA)
   *   B  = normal EOA, token'ı alan taraf
   *   X  = sponsor EOA, paymaster'ın sahibi ve depozitoyu yatıran
   *   relayer = UserOperation'ı zincire ileten EOA (bundler'ın gönderim rolü)
   *
   * Kritik ayrıntı: ownerA'yı Hardhat'in hazır (10000 ETH'li) hesaplarından
   * DEĞİL, sıfır bakiyeli rastgele bir cüzdandan üretiyoruz. Böylece "A hiç ETH'i
   * olmadan token gönderebildi" iddiası tartışmasız biçimde kanıtlanıyor.
   */
  async function deployFixture() {
    const [deployer, sponsorX, relayer, walletB, outsider] = await ethers.getSigners();

    // A'nın sahibi: bakiyesi tam olarak 0 olan taze bir cüzdan.
    const ownerA = ethers.Wallet.createRandom().connect(ethers.provider);

    // Local ağda EntryPoint'i kendimiz deploy ediyoruz.
    // (Sepolia'da tüm ağlarda ortak olan resmi v0.6 adresi kullanılır.)
    const entryPoint = await (await ethers.getContractFactory("EntryPoint")).deploy();
    const entryPointAddress = await entryPoint.getAddress();

    const token = await (await ethers.getContractFactory("TestToken", deployer)).deploy();

    // Gerçek hesaplar hiçbir zaman doğrudan deploy edilmez — hepsi factory
    // üzerinden proxy olarak yaratılır (implementation'ın kendi constructor'ı
    // _disableInitializers() çağırır, bu yüzden implementation'ın kendisi
    // asla birinin gerçek cüzdanı olamaz).
    const accountFactory = await (
      await ethers.getContractFactory("SimpleAccountFactory", deployer)
    ).deploy(entryPointAddress);

    const accountAAddress = await accountFactory.computeAccountAddress(ownerA.address, 0n);
    await accountFactory.createAccount(ownerA.address, 0n);
    const accountA = await ethers.getContractAt("SimpleAccount", accountAAddress);

    // Yetkisiz hesap: negatif testte paymaster'ı kullanmaya çalışacak.
    const unauthorizedAddress = await accountFactory.computeAccountAddress(outsider.address, 0n);
    await accountFactory.createAccount(outsider.address, 0n);
    const unauthorizedAccount = await ethers.getContractAt("SimpleAccount", unauthorizedAddress);

    // Paymaster'ın sahibi sponsor X — depozitoyu o yatırır, politikayı o belirler.
    const paymaster = await (
      await ethers.getContractFactory("PaymasterContract", sponsorX)
    ).deploy(entryPointAddress);

    // X yalnızca A'yı sponsorlar.
    await paymaster.connect(sponsorX).setSponsoredAccount(await accountA.getAddress(), true);

    // X, EntryPoint'e depozito yatırır. İşlem anında düşecek olan bakiye budur.
    await paymaster.connect(sponsorX).deposit({ value: SPONSOR_DEPOSIT });

    // A'ya transfer edilecek token'ları bas.
    await token.connect(deployer).mint(await accountA.getAddress(), INITIAL_MINT);

    return {
      entryPoint,
      entryPointAddress,
      token,
      accountFactory,
      accountA,
      unauthorizedAccount,
      paymaster,
      deployer,
      sponsorX,
      relayer,
      walletB,
      outsider,
      ownerA,
    };
  }

  /** Verilen parametrelerle imzalanmış, gönderime hazır bir UserOperation üretir. */
  async function buildSignedTransferOp(
    ctx: Awaited<ReturnType<typeof deployFixture>>,
    opts: {
      account?: string;
      signer?: HardhatEthersSigner | ethers.Wallet | ethers.HDNodeWallet;
      paymaster?: string;
      recipient?: string;
      amount?: bigint;
    } = {}
  ): Promise<UserOperation> {
    const account = opts.account ?? (await ctx.accountA.getAddress());
    const signer = opts.signer ?? ctx.ownerA;
    const paymaster = opts.paymaster ?? (await ctx.paymaster.getAddress());
    const recipient = opts.recipient ?? ctx.walletB.address;
    const amount = opts.amount ?? TRANSFER_AMOUNT;

    // İç çağrı: TestToken.transfer(B, amount)
    const transferCallData = ctx.token.interface.encodeFunctionData("transfer", [recipient, amount]);

    // Dış çağrı: SimpleAccount.execute(token, 0, transferCallData)
    const callData = ctx.accountA.interface.encodeFunctionData("execute", [
      await ctx.token.getAddress(),
      0,
      transferCallData,
    ]);

    const feeData = await ethers.provider.getFeeData();
    const maxFeePerGas = feeData.maxFeePerGas ?? ethers.parseUnits("10", "gwei");
    const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei");

    const unsignedOp = buildUserOp({
      sender: account,
      nonce: await ctx.entryPoint.getNonce(account, 0),
      callData,
      paymaster,
      maxFeePerGas,
      maxPriorityFeePerGas,
    });

    return signUserOp(unsignedOp, signer as unknown as ethers.Signer, {
      getUserOpHash: (op) => ctx.entryPoint.getUserOpHash(op as never),
    });
  }

  describe("Mutlu yol — sponsorlu transfer", () => {
    it("A'dan B'ye token transfer eder ve gas'ı sponsor öder", async () => {
      const ctx = await loadFixture(deployFixture);
      const accountAddress = await ctx.accountA.getAddress();
      const paymasterAddress = await ctx.paymaster.getAddress();

      const before = {
        aTokens: await ctx.token.balanceOf(accountAddress),
        bTokens: await ctx.token.balanceOf(ctx.walletB.address),
        aEth: await ethers.provider.getBalance(accountAddress),
        ownerAEth: await ethers.provider.getBalance(ctx.ownerA.address),
        sponsorDeposit: await ctx.entryPoint.balanceOf(paymasterAddress),
      };

      // Ön koşul: A tarafında hiç ETH yok. Kanıtın temeli bu.
      expect(before.aEth, "SimpleAccount başlangıçta 0 ETH olmalı").to.equal(0n);
      expect(before.ownerAEth, "A'nın sahibi başlangıçta 0 ETH olmalı").to.equal(0n);

      const userOp = await buildSignedTransferOp(ctx);

      // Relayer, bundler'ın gönderim rolünü üstlenerek operasyonu zincire iletir.
      const tx = await ctx.entryPoint.connect(ctx.relayer).handleOps([userOp], ctx.relayer.address);
      const receipt = await tx.wait();
      expect(receipt?.status, "işlem başarılı olmalı").to.equal(1);

      const after = {
        aTokens: await ctx.token.balanceOf(accountAddress),
        bTokens: await ctx.token.balanceOf(ctx.walletB.address),
        aEth: await ethers.provider.getBalance(accountAddress),
        ownerAEth: await ethers.provider.getBalance(ctx.ownerA.address),
        sponsorDeposit: await ctx.entryPoint.balanceOf(paymasterAddress),
      };

      // 1) Token gerçekten taşındı.
      expect(after.bTokens - before.bTokens, "B token almalı").to.equal(TRANSFER_AMOUNT);
      expect(before.aTokens - after.aTokens, "A'nın token'ı azalmalı").to.equal(TRANSFER_AMOUNT);

      // 2) A hiç ETH harcamadı — ne kontrat cüzdanı ne de sahibi.
      expect(after.aEth, "SimpleAccount hâlâ 0 ETH olmalı").to.equal(0n);
      expect(after.ownerAEth, "A'nın sahibi hâlâ 0 ETH olmalı").to.equal(0n);

      // 3) Faturayı sponsor ödedi: depozitosu azaldı.
      expect(after.sponsorDeposit, "sponsor depozitosu azalmalı").to.be.lessThan(before.sponsorDeposit);
    });

    it("gerçek gas maliyetini GasSponsored olayıyla raporlar", async () => {
      const ctx = await loadFixture(deployFixture);
      const accountAddress = await ctx.accountA.getAddress();
      const paymasterAddress = await ctx.paymaster.getAddress();

      const depositBefore = await ctx.entryPoint.balanceOf(paymasterAddress);
      const userOp = await buildSignedTransferOp(ctx);

      await expect(ctx.entryPoint.connect(ctx.relayer).handleOps([userOp], ctx.relayer.address))
        .to.emit(ctx.paymaster, "GasSponsored")
        .withArgs(accountAddress, (cost: bigint) => cost > 0n);

      const depositAfter = await ctx.entryPoint.balanceOf(paymasterAddress);
      const sponsored = await ctx.paymaster.totalGasSponsored();

      // Muhasebe tutarlı olmalı: raporlanan maliyet, depozitodaki düşüşü aşamaz.
      // (EntryPoint kullanılmayan ön ödemeyi geri iade ettiği için birebir eşit olmayabilir.)
      expect(sponsored, "sponsorlanan maliyet pozitif olmalı").to.be.greaterThan(0n);
      expect(sponsored, "sponsorlanan maliyet depozito düşüşünü aşmamalı").to.be.lessThanOrEqual(
        depositBefore - depositAfter
      );
    });

    it("hesabın nonce'unu artırarak tekrar oynatmayı (replay) engeller", async () => {
      const ctx = await loadFixture(deployFixture);
      const accountAddress = await ctx.accountA.getAddress();

      const userOp = await buildSignedTransferOp(ctx);
      await ctx.entryPoint.connect(ctx.relayer).handleOps([userOp], ctx.relayer.address);

      expect(await ctx.entryPoint.getNonce(accountAddress, 0)).to.equal(1n);

      // Aynı operasyonu yeniden göndermek nonce nedeniyle reddedilmeli.
      // Nonce yönetimini biz yazmıyoruz; EntryPoint'in NonceManager'ı sağlıyor.
      await expect(
        ctx.entryPoint.connect(ctx.relayer).handleOps([userOp], ctx.relayer.address)
      ).to.be.revertedWithCustomError(ctx.entryPoint, "FailedOp").withArgs(0, "AA25 invalid account nonce");
    });
  });

  describe("Negatif testler — doğrulama gerçekten çalışıyor mu?", () => {
    it("yanlış anahtarla imzalanmış operasyonu reddeder", async () => {
      const ctx = await loadFixture(deployFixture);

      // A'nın sahibi değil, başka biri imzalıyor.
      const userOp = await buildSignedTransferOp(ctx, { signer: ctx.outsider });

      await expect(ctx.entryPoint.connect(ctx.relayer).handleOps([userOp], ctx.relayer.address))
        .to.be.revertedWithCustomError(ctx.entryPoint, "FailedOp")
        .withArgs(0, "AA24 signature error");
    });

    it("sponsorluk listesinde olmayan hesabın paymaster'ı kullanmasını engeller", async () => {
      const ctx = await loadFixture(deployFixture);
      const unauthorizedAddress = await ctx.unauthorizedAccount.getAddress();

      // Bu hesap için setSponsoredAccount hiç çağrılmadı.
      const userOp = await buildSignedTransferOp(ctx, {
        account: unauthorizedAddress,
        signer: ctx.outsider,
      });

      await expect(ctx.entryPoint.connect(ctx.relayer).handleOps([userOp], ctx.relayer.address))
        .to.be.revertedWithCustomError(ctx.entryPoint, "FailedOp")
        .withArgs(0, "AA33 reverted: PaymasterContract: account not sponsored");
    });

    it("sponsorun depozitosu yetersizse operasyonu reddeder", async () => {
      const ctx = await loadFixture(deployFixture);
      const paymasterAddress = await ctx.paymaster.getAddress();

      // Sponsor depozitosunun neredeyse tamamını çeker.
      const deposit = await ctx.entryPoint.balanceOf(paymasterAddress);
      await ctx.paymaster.connect(ctx.sponsorX).withdrawTo(ctx.sponsorX.address, deposit - 1n);

      const userOp = await buildSignedTransferOp(ctx);

      // Bu kontrolü EntryPoint'in kendisi yapar (EntryPoint.sol:448).
      await expect(ctx.entryPoint.connect(ctx.relayer).handleOps([userOp], ctx.relayer.address))
        .to.be.revertedWithCustomError(ctx.entryPoint, "FailedOp")
        .withArgs(0, "AA31 paymaster deposit too low");
    });

    it("operasyon başına maliyet tavanı aşıldığında reddeder", async () => {
      const ctx = await loadFixture(deployFixture);

      // Tavanı gerçekçi maliyetin çok altına çek.
      await ctx.paymaster.connect(ctx.sponsorX).setMaxCostPerOperation(1n);

      const userOp = await buildSignedTransferOp(ctx);

      await expect(ctx.entryPoint.connect(ctx.relayer).handleOps([userOp], ctx.relayer.address))
        .to.be.revertedWithCustomError(ctx.entryPoint, "FailedOp")
        .withArgs(0, "AA33 reverted: PaymasterContract: cost exceeds per-op limit");
    });

    it("sponsorluk izni geri alındığında transferi durdurur", async () => {
      const ctx = await loadFixture(deployFixture);
      const accountAddress = await ctx.accountA.getAddress();

      await ctx.paymaster.connect(ctx.sponsorX).setSponsoredAccount(accountAddress, false);

      const userOp = await buildSignedTransferOp(ctx);

      await expect(ctx.entryPoint.connect(ctx.relayer).handleOps([userOp], ctx.relayer.address))
        .to.be.revertedWithCustomError(ctx.entryPoint, "FailedOp")
        .withArgs(0, "AA33 reverted: PaymasterContract: account not sponsored");
    });
  });

  describe("Erişim kontrolü", () => {
    it("SimpleAccount.execute'u yabancıların çağırmasını engeller", async () => {
      const ctx = await loadFixture(deployFixture);
      const transferCallData = ctx.token.interface.encodeFunctionData("transfer", [
        ctx.outsider.address,
        TRANSFER_AMOUNT,
      ]);

      await expect(
        ctx.accountA.connect(ctx.outsider).execute(await ctx.token.getAddress(), 0, transferCallData)
      ).to.be.revertedWith("SimpleAccount: not Owner or EntryPoint");
    });

    it("sponsorluk listesini sadece paymaster sahibinin değiştirmesine izin verir", async () => {
      const ctx = await loadFixture(deployFixture);

      await expect(
        ctx.paymaster.connect(ctx.outsider).setSponsoredAccount(ctx.outsider.address, true)
      ).to.be.revertedWith("Ownable: caller is not the owner");
    });
  });

  describe("Yardımcı fonksiyonlar", () => {
    it("paymaster'lı operasyonda ön ödemeyi doğrulama limitini 3 kat sayarak hesaplar", () => {
      const withPaymaster = requiredPrefund({
        callGasLimit: 100n,
        verificationGasLimit: 200n,
        preVerificationGas: 50n,
        maxFeePerGas: 2n,
        paymasterAndData: "0x" + "11".repeat(20),
      });
      // (100 + 200*3 + 50) * 2 = 1500
      expect(withPaymaster).to.equal(1500n);

      const withoutPaymaster = requiredPrefund({
        callGasLimit: 100n,
        verificationGasLimit: 200n,
        preVerificationGas: 50n,
        maxFeePerGas: 2n,
        paymasterAndData: "0x",
      });
      // (100 + 200 + 50) * 2 = 700
      expect(withoutPaymaster).to.equal(700n);
    });
  });
});
