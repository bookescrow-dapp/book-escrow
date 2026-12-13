// 管理者調整參數：數值從環境變數讀入（由 set-params.ps1 帶入）
const { ethers } = require("hardhat");
const dep = require("../deployments/baseSepolia.json");

async function main() {
  const sellerDep = ethers.parseEther(process.env.SELLER_DEP); // 賣方保證金（ETH）
  const buyerDep = ethers.parseEther(process.env.BUYER_DEP);   // 買方保證金（ETH）
  const period = BigInt(process.env.PERIOD);                    // 面交期限（秒）
  const maxActive = BigInt(process.env.MAX_ACTIVE);             // 每人同時進行中交易上限

  const [admin] = await ethers.getSigners();
  const c = await ethers.getContractAt("BookEscrow", dep.address, admin);
  console.log("admin:", admin.address);
  console.log("新參數:", process.env.SELLER_DEP, "/", process.env.BUYER_DEP, "ETH,", period.toString(), "秒, 上限", maxActive.toString());

  const tx = await c.setParams(sellerDep, buyerDep, period, maxActive);
  console.log("tx hash:", tx.hash);
  await tx.wait(1);

  // 讀回鏈上數值確認
  console.log("鏈上 sellerDeposit:", ethers.formatEther(await c.sellerDepositAmount()), "ETH");
  console.log("鏈上 buyerDeposit :", ethers.formatEther(await c.buyerDepositAmount()), "ETH");
  console.log("鏈上 deliveryPeriod:", (await c.deliveryPeriod()).toString(), "秒");
  console.log("鏈上 maxActiveTrades:", (await c.maxActiveTrades()).toString());
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
