// 唯讀檢查：確認鏈上合約程式碼與預設參數（不需要私鑰）
const { ethers } = require("hardhat");
const dep = require("../deployments/baseSepolia.json");
async function main() {
  const code = await ethers.provider.getCode(dep.address);
  const local = (await ethers.getContractFactory("BookEscrow")).interface;
  const art = require("../artifacts/contracts/BookEscrow.sol/BookEscrow.json");
  console.log("鏈上 bytecode 長度:", (code.length - 2) / 2, "本機:", (art.deployedBytecode.length - 2) / 2);
  const c = new ethers.Contract(dep.address, local, ethers.provider);
  const ADMIN = await c.DEFAULT_ADMIN_ROLE();
  console.log("deployer 是管理者:", await c.hasRole(ADMIN, dep.deployer));
  console.log("nextListingId    :", (await c.nextListingId()).toString());
  console.log("sellerDeposit    :", ethers.formatEther(await c.sellerDepositAmount()), "ETH");
  console.log("buyerDeposit     :", ethers.formatEther(await c.buyerDepositAmount()), "ETH");
  console.log("deliveryPeriod   :", (await c.deliveryPeriod()).toString(), "秒");
  console.log("maxActiveTrades  :", (await c.maxActiveTrades()).toString());
  const d = await c.eip712Domain();
  console.log("EIP-712 domain   :", d.name, d.version, d.chainId.toString(), d.verifyingContract);
  const rc = await ethers.provider.getTransactionReceipt(dep.txHash);
  console.log("部署交易狀態     :", rc.status === 1 ? "成功" : "失敗", "gasUsed", rc.gasUsed.toString());
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
