// 部署前檢查：印出部署者地址與餘額（不會印出私鑰）
const { ethers, network } = require("hardhat");
async function main() {
  const signers = await ethers.getSigners();
  if (signers.length === 0) throw new Error("沒有設定私鑰，請先執行 npx hardhat vars set BASE_SEPOLIA_PRIVATE_KEY");
  const [deployer] = signers;
  const bal = await ethers.provider.getBalance(deployer.address);
  console.log("network :", network.name, (await ethers.provider.getNetwork()).chainId.toString());
  console.log("deployer:", deployer.address);
  console.log("balance :", ethers.formatEther(bal), "ETH");
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
