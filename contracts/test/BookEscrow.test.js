const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const URI = "ipfs://QmWnjo2jWCWQUyGf9a42NQkLmNrpLnd7biEMBhKqdLaiuZ";
const ISBN = ethers.id("9789861234567");
const PRICE = ethers.parseEther("0.01");
const DEP = ethers.parseEther("0.001");

// 買方產生 EIP-712 簽章（跟前端要做的事一樣）
async function signConfirm(signer, escrow, listingId, buyer, deadline) {
  const { chainId } = await ethers.provider.getNetwork();
  const domain = { name: "BookEscrow", version: "1", chainId, verifyingContract: await escrow.getAddress() };
  const types = { Confirm: [
    { name: "listingId", type: "uint256" },
    { name: "buyer", type: "address" },
    { name: "deadline", type: "uint256" },
  ] };
  return signer.signTypedData(domain, types, { listingId, buyer, deadline });
}

describe("BookEscrow", function () {
  async function deploy() {
    const [admin, seller, buyer, other, arbiter] = await ethers.getSigners();
    const escrow = await (await ethers.getContractFactory("BookEscrow")).deploy();
    await escrow.grantRole(await escrow.ARBITER_ROLE(), arbiter.address);
    return { escrow, admin, seller, buyer, other, arbiter };
  }
  // 上架 + 購買，回傳 listingId 0
  async function paid() {
    const f = await loadFixture(deploy);
    await f.escrow.connect(f.seller).listBook(ISBN, URI, PRICE, { value: DEP });
    await f.escrow.connect(f.buyer).buyBook(0, { value: PRICE + DEP });
    return f;
  }

  it("上架後 listings / nextListingId / getListings 讀得到 metadataURI", async () => {
    const { escrow, seller } = await loadFixture(deploy);
    await expect(escrow.connect(seller).listBook(ISBN, URI, PRICE, { value: DEP }))
      .to.emit(escrow, "BookListed").withArgs(0, seller.address, PRICE, ISBN, URI);
    expect(await escrow.nextListingId()).to.equal(1);
    const l = await escrow.listings(0);
    expect(l.metadataURI).to.equal(URI);
    expect(l.status).to.equal(0);
    const page = await escrow.getListings(0, 10);
    expect(page.length).to.equal(1);
    expect(page[0].seller).to.equal(seller.address);
  });

  it("正常完成：買方簽章 → 賣方提交 → 分帳 → 提領", async () => {
    const { escrow, seller, buyer } = await paid();
    const deadline = (await time.latest()) + 60;
    const sig = await signConfirm(buyer, escrow, 0, buyer.address, deadline);
    await expect(escrow.connect(seller).confirmDelivery(0, deadline, sig))
      .to.emit(escrow, "DeliveryConfirmed").withArgs(0, buyer.address, seller.address);
    expect(await escrow.pendingWithdrawals(seller.address)).to.equal(PRICE + DEP);
    expect(await escrow.pendingWithdrawals(buyer.address)).to.equal(DEP);
    expect(await escrow.activeTrades(buyer.address)).to.equal(0);
    await expect(escrow.connect(seller).withdraw()).to.changeEtherBalance(seller, PRICE + DEP);
    // 同一張簽章再送一次 → 狀態已不是 Paid
    await expect(escrow.connect(seller).confirmDelivery(0, deadline, sig))
      .to.be.revertedWithCustomError(escrow, "InvalidStatus");
  });

  it("過期簽章會 revert", async () => {
    const { escrow, seller, buyer } = await paid();
    const deadline = (await time.latest()) + 60;
    const sig = await signConfirm(buyer, escrow, 0, buyer.address, deadline);
    await time.increase(61);
    await expect(escrow.connect(seller).confirmDelivery(0, deadline, sig))
      .to.be.revertedWithCustomError(escrow, "SignatureExpired");
  });

  it("他人（C）的簽章會 revert", async () => {
    const { escrow, seller, buyer, other } = await paid();
    const deadline = (await time.latest()) + 60;
    const sig = await signConfirm(other, escrow, 0, buyer.address, deadline);
    await expect(escrow.connect(seller).confirmDelivery(0, deadline, sig))
      .to.be.revertedWithCustomError(escrow, "InvalidSigner");
  });

  it("簽章綁定 listingId，不能拿去別筆交易用", async () => {
    const { escrow, seller, buyer } = await paid();
    await escrow.connect(seller).listBook(ISBN, URI, PRICE, { value: DEP });
    await escrow.connect(buyer).buyBook(1, { value: PRICE + DEP });
    const deadline = (await time.latest()) + 60;
    const sigFor0 = await signConfirm(buyer, escrow, 0, buyer.address, deadline);
    await expect(escrow.connect(seller).confirmDelivery(1, deadline, sigFor0))
      .to.be.revertedWithCustomError(escrow, "InvalidSigner");
  });

  it("非賣方不能提交 confirmDelivery", async () => {
    const { escrow, buyer, other } = await paid();
    const deadline = (await time.latest()) + 60;
    const sig = await signConfirm(buyer, escrow, 0, buyer.address, deadline);
    await expect(escrow.connect(other).confirmDelivery(0, deadline, sig))
      .to.be.revertedWithCustomError(escrow, "NotSeller");
  });

  it("逾時退款：期限前不行，期限後買方拿回全部 + 賣方保證金", async () => {
    const f = await loadFixture(deploy);
    await f.escrow.setParams(DEP, DEP, 120, 3); // Demo 用 2 分鐘
    await f.escrow.connect(f.seller).listBook(ISBN, URI, PRICE, { value: DEP });
    await f.escrow.connect(f.buyer).buyBook(0, { value: PRICE + DEP });
    await expect(f.escrow.connect(f.buyer).claimTimeoutRefund(0))
      .to.be.revertedWithCustomError(f.escrow, "DeadlineNotReached");
    await time.increase(121);
    await expect(f.escrow.connect(f.seller).claimTimeoutRefund(0))
      .to.be.revertedWithCustomError(f.escrow, "NotBuyer");
    await f.escrow.connect(f.buyer).claimTimeoutRefund(0);
    expect(await f.escrow.pendingWithdrawals(f.buyer.address)).to.equal(PRICE + DEP + DEP);
    expect((await f.escrow.listings(0)).status).to.equal(3); // Refunded
  });

  it("爭議：凍結後不能逾時退款；仲裁買方勝", async () => {
    const { escrow, buyer, arbiter, other } = await paid();
    const ev = ethers.id("photo");
    await expect(escrow.connect(other).raiseDispute(0, ev)).to.be.revertedWithCustomError(escrow, "NotParty");
    await escrow.connect(buyer).raiseDispute(0, ev);
    await time.increase(8 * 24 * 3600);
    await expect(escrow.connect(buyer).claimTimeoutRefund(0)).to.be.revertedWithCustomError(escrow, "InvalidStatus");
    await expect(escrow.connect(other).resolveDispute(0, true))
      .to.be.revertedWithCustomError(escrow, "AccessControlUnauthorizedAccount");
    await escrow.connect(arbiter).resolveDispute(0, true);
    expect(await escrow.pendingWithdrawals(buyer.address)).to.equal(PRICE + DEP + DEP);
    expect((await escrow.listings(0)).evidenceHash).to.equal(ev);
  });

  it("爭議：仲裁賣方勝", async () => {
    const { escrow, seller, arbiter } = await paid();
    await escrow.connect(seller).raiseDispute(0, ethers.id("x"));
    await escrow.connect(arbiter).resolveDispute(0, false);
    expect(await escrow.pendingWithdrawals(seller.address)).to.equal(PRICE + DEP + DEP);
    expect((await escrow.listings(0)).status).to.equal(2); // Completed
  });

  it("仲裁者不能動非爭議中的交易", async () => {
    const { escrow, arbiter } = await paid();
    await expect(escrow.connect(arbiter).resolveDispute(0, true)).to.be.revertedWithCustomError(escrow, "InvalidStatus");
  });

  it("期限過後不能發起爭議", async () => {
    const { escrow, buyer } = await paid();
    await time.increase(7 * 24 * 3600 + 1);
    await expect(escrow.connect(buyer).raiseDispute(0, ethers.id("x"))).to.be.revertedWithCustomError(escrow, "DeadlinePassed");
  });

  it("防濫用：賣方不能買自己的書、金額要剛好、同時最多 3 筆", async () => {
    const { escrow, seller, buyer } = await loadFixture(deploy);
    for (let i = 0; i < 4; i++) await escrow.connect(seller).listBook(ISBN, URI, PRICE, { value: DEP });
    await expect(escrow.connect(seller).buyBook(0, { value: PRICE + DEP })).to.be.revertedWithCustomError(escrow, "SellerCannotBuy");
    await expect(escrow.connect(buyer).buyBook(0, { value: PRICE })).to.be.revertedWithCustomError(escrow, "WrongPayment");
    for (let i = 0; i < 3; i++) await escrow.connect(buyer).buyBook(i, { value: PRICE + DEP });
    await expect(escrow.connect(buyer).buyBook(3, { value: PRICE + DEP })).to.be.revertedWithCustomError(escrow, "TooManyActiveTrades");
  });

  it("下架：只限 Listed 和賣方本人", async () => {
    const { escrow, seller, buyer } = await paid();
    await expect(escrow.connect(seller).cancelListing(0)).to.be.revertedWithCustomError(escrow, "InvalidStatus");
    await escrow.connect(seller).listBook(ISBN, URI, PRICE, { value: DEP });
    await expect(escrow.connect(buyer).cancelListing(1)).to.be.revertedWithCustomError(escrow, "NotSeller");
    await escrow.connect(seller).cancelListing(1);
    expect(await escrow.pendingWithdrawals(seller.address)).to.equal(DEP);
  });

  it("參數快照：上架後改保證金，不影響已上架的書", async () => {
    const { escrow, seller, buyer } = await loadFixture(deploy);
    await escrow.connect(seller).listBook(ISBN, URI, PRICE, { value: DEP });
    await escrow.setParams(DEP * 5n, DEP * 5n, 60, 3);
    expect(await escrow.getBuyAmount(0)).to.equal(PRICE + DEP);
    await escrow.connect(buyer).buyBook(0, { value: PRICE + DEP });
  });

  it("非管理者不能改參數", async () => {
    const { escrow, other } = await loadFixture(deploy);
    await expect(escrow.connect(other).setParams(0, 0, 60, 3))
      .to.be.revertedWithCustomError(escrow, "AccessControlUnauthorizedAccount");
  });

  it("重入攻擊：withdraw 在 receive 裡再呼叫會失敗", async () => {
    const { escrow } = await loadFixture(deploy);
    const atk = await (await ethers.getContractFactory("Attacker")).deploy(await escrow.getAddress());
    await atk.setup({ value: DEP });
    await expect(atk.attack()).to.be.revertedWithCustomError(escrow, "TransferFailed");
    expect(await escrow.pendingWithdrawals(await atk.getAddress())).to.equal(DEP);
  });

  it("沒有餘額不能提領", async () => {
    const { escrow, other } = await loadFixture(deploy);
    await expect(escrow.connect(other).withdraw()).to.be.revertedWithCustomError(escrow, "NothingToWithdraw");
  });
});
