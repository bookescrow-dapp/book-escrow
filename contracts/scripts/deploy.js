// 部署 BookEscrow 並把結果寫進 deployments/<network>.json
const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("deployer:", deployer.address);

  const factory = await ethers.getContractFactory("BookEscrow");
  const escrow = await factory.deploy();
  const tx = escrow.deploymentTransaction();
  console.log("tx hash :", tx.hash);

  // 等 2 個區塊確認，避免後續讀不到
  const receipt = await tx.wait(2);
  const address = await escrow.getAddress();
  console.log("address :", address);
  console.log("block   :", receipt.blockNumber);

  const out = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    contract: "BookEscrow",
    address,
    deployer: deployer.address,
    txHash: tx.hash,
    blockNumber: receipt.blockNumber, // 前端撈事件時可以從這個區塊開始掃
    deployedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.join(__dirname, "..", "deployments"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, "..", "deployments", `${network.name}.json`), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
