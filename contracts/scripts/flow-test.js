// 鏈上完整流程測試：上架 → 購買 → 買方 EIP-712 簽章 → 賣方確認放款 → 雙方提領
// 賣方 = 部署錢包；買方 = 臨時產生的錢包（由賣方轉入少量測試幣，結束後餘額轉回賣方）
const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");

const URI = "ipfs://QmWnjo2jWCWQUyGf9a42NQkLmNrpLnd7biEMBhKqdLaiuZ";
const ISBN_HASH = ethers.id("9789861234567");
const PRICE = ethers.parseEther("0.000001"); // 測試書價
const BUYER_GAS_UNITS = 400000n; // 買方 buyBook + withdraw + 轉回 所需 gas 的寬鬆上限
const L1_FEE_MARGIN = ethers.parseEther("0.000005"); // Base 另外收的 L1 data fee 餘裕
const SWEEP_MARGIN = ethers.parseEther("0.000002"); // 轉回時保留給手續費的餘裕

const log = [];
function step(name, data) {
  // 紀錄每一步，最後寫成 JSON
  console.log(`✔ ${name}`, data ?? "");
  log.push({ step: name, ...data });
}

// 取得合約：本機鏈就現場部署一份，Base Sepolia 用已部署的地址
async function getEscrow(seller) {
  if (network.name === "hardhat") {
    const c = await (await ethers.getContractFactory("BookEscrow", seller)).deploy();
    await c.waitForDeployment();
    await (await c.setParams(10_000_000_000n, 10_000_000_000n, 604800, 3)).wait();
    return c;
  }
  const dep = require("../deployments/baseSepolia.json");
  return ethers.getContractAt("BookEscrow", dep.address, seller);
}

// 買方對 Confirm(listingId, buyer, deadline) 簽章，格式與前端相同
async function signConfirm(buyer, escrow, listingId, deadline) {
  const { chainId } = await ethers.provider.getNetwork();
  const domain = { name: "BookEscrow", version: "1", chainId, verifyingContract: await escrow.getAddress() };
  const types = { Confirm: [
    { name: "listingId", type: "uint256" },
    { name: "buyer", type: "address" },
    { name: "deadline", type: "uint256" },
  ] };
  return buyer.signTypedData(domain, types, { listingId, buyer: buyer.address, deadline });
}

// 預期會 revert 的呼叫用 staticCall 檢查（不送交易、不花 gas）
async function expectRevert(promise, errorName, escrow) {
  try {
    await promise;
  } catch (e) {
    const parsed = e.data ? escrow.interface.parseError(e.data) : null;
    const name = parsed?.name ?? e.revert?.name ?? e.shortMessage;
    if (name === errorName) return name;
    throw new Error(`預期 ${errorName}，實際是 ${name}`);
  }
  throw new Error(`預期 ${errorName}，但呼叫成功了`);
}

async function main() {
  const [seller] = await ethers.getSigners();
  const escrow = await getEscrow(seller);
  const escrowAddr = await escrow.getAddress();
  step("合約", { network: network.name, escrow: escrowAddr, seller: seller.address });

  // 1. 產生臨時買方錢包；私鑰存到 scratchpad，萬一中途失敗還能把錢領回
  const buyer = ethers.Wallet.createRandom().connect(ethers.provider);
  const keyFile = path.join(__dirname, "..", `flow-buyer-${network.name}.json`);
  fs.writeFileSync(keyFile, JSON.stringify({ address: buyer.address, privateKey: buyer.privateKey }));
  step("建立臨時買方", { buyer: buyer.address });

  // 2. 賣方轉測試幣給買方：書款 + 買方保證金 + gas 預算
  const sellerDep = await escrow.sellerDepositAmount();
  const buyerDep = await escrow.buyerDepositAmount();
  // gas 預算依當下 gas 價格計算（本機鏈與 Base Sepolia 差很多）
  const { maxFeePerGas } = await ethers.provider.getFeeData();
  const fund = PRICE + buyerDep + BUYER_GAS_UNITS * maxFeePerGas + L1_FEE_MARGIN;
  const fundTx = await seller.sendTransaction({ to: buyer.address, value: fund });
  await fundTx.wait();
  step("轉測試幣給買方", { tx: fundTx.hash, amount: ethers.formatEther(fund) });

  // 3. 賣方上架
  const listTx = await escrow.listBook(ISBN_HASH, URI, PRICE, { value: sellerDep });
  const listRc = await listTx.wait();
  const listedEv = listRc.logs.map((l) => { try { return escrow.interface.parseLog(l); } catch { return null; } })
    .find((e) => e?.name === "BookListed");
  const id = listedEv.args.listingId;
  step("上架 listBook", { tx: listTx.hash, listingId: id.toString() });

  // 4. 買方購買
  const amount = await escrow.getBuyAmount(id);
  const buyTx = await escrow.connect(buyer).buyBook(id, { value: amount });
  await buyTx.wait();
  const afterBuy = await escrow.getListing(id);
  step("購買 buyBook", { tx: buyTx.hash, status: Number(afterBuy.status), deliveryDeadline: afterBuy.deliveryDeadline.toString() });

  // 5. 買方簽章（deadline 用鏈上時間 + 60 秒，避免本機時鐘誤差）
  const now = (await ethers.provider.getBlock("latest")).timestamp;
  const deadline = now + 60;
  const sig = await signConfirm(buyer, escrow, id, deadline);

  // 5a. 攻擊檢查（staticCall，不花 gas）：他人簽章、過期簽章
  const stranger = ethers.Wallet.createRandom();
  const badSig = await signConfirm(stranger, escrow, id, deadline);
  step("他人簽章被拒", { error: await expectRevert(escrow.confirmDelivery.staticCall(id, deadline, badSig), "InvalidSigner", escrow) });
  const expired = now - 1;
  const expiredSig = await signConfirm(buyer, escrow, id, expired);
  step("過期簽章被拒", { error: await expectRevert(escrow.confirmDelivery.staticCall(id, expired, expiredSig), "SignatureExpired", escrow) });

  // 6. 賣方提交正確簽章
  const confirmTx = await escrow.confirmDelivery(id, deadline, sig);
  await confirmTx.wait();
  const afterConfirm = await escrow.getListing(id);
  step("確認放款 confirmDelivery", { tx: confirmTx.hash, status: Number(afterConfirm.status) });

  // 6a. 同一張簽章重送應被拒
  step("重放簽章被拒", { error: await expectRevert(escrow.confirmDelivery.staticCall(id, deadline, sig), "InvalidStatus", escrow) });

  // 7. 檢查待提領餘額
  const pendSeller = await escrow.pendingWithdrawals(seller.address);
  const pendBuyer = await escrow.pendingWithdrawals(buyer.address);
  if (pendBuyer !== buyerDep) throw new Error(`買方待提領應為 ${buyerDep}，實際 ${pendBuyer}`);
  if (pendSeller < PRICE + sellerDep) throw new Error(`賣方待提領不足：${pendSeller}`);
  step("待提領餘額正確", { seller: ethers.formatEther(pendSeller), buyer: ethers.formatEther(pendBuyer) });

  // 8. 雙方提領
  const wB = await escrow.connect(buyer).withdraw();
  await wB.wait();
  const wS = await escrow.withdraw();
  await wS.wait();
  step("雙方提領 withdraw", { buyerTx: wB.hash, sellerTx: wS.hash });

  // 9. 買方剩餘測試幣轉回賣方
  const bal = await ethers.provider.getBalance(buyer.address);
  const fee = await ethers.provider.getFeeData();
  const back = bal - 21000n * fee.maxFeePerGas - SWEEP_MARGIN;
  if (back > 0n) {
    const sweep = await buyer.sendTransaction({ to: seller.address, value: back });
    await sweep.wait();
    step("買方餘額轉回賣方", { tx: sweep.hash, amount: ethers.formatEther(back) });
  }

  const outFile = path.join(__dirname, "..", "deployments", `flow-test-${network.name}.json`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ at: new Date().toISOString(), escrow: escrowAddr, listingId: id.toString(), steps: log }, null, 2));
  console.log(`\n全部完成，紀錄已寫入 ${outFile}`);
}

main().catch((e) => { console.error("✘ 失敗：", e.shortMessage ?? e.message); process.exitCode = 1; });
