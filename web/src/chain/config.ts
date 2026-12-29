// 鏈與合約設定。預設是 Base Sepolia 上已部署的合約；
// 本機測試鏈可用 PUBLIC_CHAIN_ID、PUBLIC_RPC_URL、PUBLIC_CONTRACT_ADDRESS 覆寫。
export const chainId = Number(import.meta.env.PUBLIC_CHAIN_ID || 84532);
export const rpcUrl: string = import.meta.env.PUBLIC_RPC_URL || 'https://sepolia.base.org';
export const contractAddress: string = import.meta.env.PUBLIC_CONTRACT_ADDRESS || '0x2c87059c8F1Ef52BAd5AB3999323042aDA3134a5';
export const chainName = chainId === 84532 ? 'Base Sepolia' : `測試鏈 ${chainId}`;
export const explorer = 'https://sepolia.basescan.org';

// 錢包裡還沒有這條鏈時，用這組參數請錢包新增
export const chainParams = {
  chainId: `0x${chainId.toString(16)}`,
  chainName,
  rpcUrls: [rpcUrl],
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  blockExplorerUrls: [explorer],
};
