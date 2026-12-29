require("@nomicfoundation/hardhat-toolbox");
const { vars } = require("hardhat/config");

// 私鑰與 API key 都放在 Hardhat vars 或 HARDHAT_VAR_* 環境變數，不寫進專案檔案
const PK = vars.has("BASE_SEPOLIA_PRIVATE_KEY") ? [vars.get("BASE_SEPOLIA_PRIVATE_KEY")] : [];
const ETHERSCAN_API_KEY = vars.has("ETHERSCAN_API_KEY") ? vars.get("ETHERSCAN_API_KEY") : "";

module.exports = {
  // 不開 optimizer、EVM 用 cancun（OpenZeppelin 5.6 需要 mcopy 指令）
  // 驗證時編譯設定必須跟部署時完全一樣，這裡不要改
  solidity: { version: "0.8.28", settings: { optimizer: { enabled: false }, evmVersion: "cancun" } },
  networks: {
    baseSepolia: {
      url: "https://sepolia.base.org", // Base 官方公開 RPC
      chainId: 84532,
      accounts: PK,
    },
  },
  // Etherscan V2：一把 etherscan.io 的 key 可以驗證所有鏈（含 Base Sepolia）
  etherscan: { apiKey: ETHERSCAN_API_KEY },
  sourcify: { enabled: false },
};
