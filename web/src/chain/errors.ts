// 合約自訂錯誤 → 使用者看得懂的說明
const reverts: Record<string, string> = {
  ListingNotFound: '找不到這筆上架資料。',
  InvalidStatus: '這筆交易的狀態已經改變，請重新整理後再試。',
  NotSeller: '只有賣方可以執行這個操作。',
  NotBuyer: '只有買方可以執行這個操作。',
  NotParty: '只有買賣雙方可以執行這個操作。',
  WrongPayment: '付款金額與合約要求不符，保證金可能剛調整過，請重新整理後再試。',
  InvalidPrice: '售價必須大於 0。',
  InvalidURI: '書籍資料太長或是空的，請縮短內容。',
  SellerCannotBuy: '不能購買自己上架的書。',
  TooManyActiveTrades: '你進行中的交易已達上限，請先完成其他交易。',
  SignatureExpired: '面交碼已過期，請買方重新產生。',
  InvalidSigner: '面交碼不是這筆交易的買方簽的。',
  DeadlineNotReached: '還沒超過面交期限，不能申請退款。',
  DeadlinePassed: '已超過面交期限，不能再提出爭議。',
  NothingToWithdraw: '目前沒有可提領的金額。',
  TransferFailed: '合約轉帳失敗，請確認錢包可以收款。',
  InvalidParams: '期限與交易上限必須大於 0。',
  AccessControlUnauthorizedAccount: '目前錢包沒有執行這個操作的權限。',
};

interface WalletError {
  code?: unknown;
  message?: string;
  shortMessage?: string;
  revert?: { name?: string } | null;
  info?: { error?: { code?: unknown; message?: unknown } };
  error?: { code?: unknown };
}

// ethers 會把錢包的錯誤包在不同層，這裡把各層的代碼都取出來
function codesOf(cause: unknown): unknown[] {
  if (typeof cause !== 'object' || cause === null) return [];
  const error = cause as WalletError;
  return [error.code, error.info?.error?.code, error.error?.code];
}

// 4100：錢包沒有授權這個帳號或方法（EIP-1193）
export const isUnauthorized = (cause: unknown) => codesOf(cause).includes(4100);

export function explain(cause: unknown): string {
  if (typeof cause !== 'object' || cause === null) return '操作失敗，請再試一次。';
  const error = cause as WalletError;
  const codes = codesOf(cause);
  // 節點原本的說明（例如 OutOfFunds）放在 info.error 裡
  const text = [error.shortMessage, error.message, error.info?.error?.message].filter(Boolean).join(' ');

  const known = error.revert?.name ? reverts[error.revert.name] : undefined;
  if (known) return known;
  if (codes.includes('ACTION_REJECTED') || codes.includes(4001)) return '你在錢包取消了這次操作。';
  if (isUnauthorized(cause)) return 'MetaMask 沒有授權這個網站使用目前的帳號。請按右上角的錢包按鈕，選「切換帳號」重新授權。';
  if (codes.includes(-32002)) return '錢包有一個等待中的請求，請先打開 MetaMask 處理。';
  if (codes.includes('INSUFFICIENT_FUNDS') || /insufficient funds|doesn't have enough funds|out ?of ?funds/i.test(text)) return '錢包的測試 ETH 不足，需要支付金額與手續費。';
  if (codes.includes('NETWORK_ERROR') || codes.includes('TIMEOUT') || /failed to fetch|rate limit|too many requests/i.test(text)) return '目前連不上區塊鏈節點，請稍後再試。';
  // 自己丟出的中文訊息直接顯示，其他錯誤不把一長串技術內容給使用者看
  if (cause instanceof Error && !error.code && /[\u4e00-\u9fff]/.test(cause.message)) return cause.message;
  const code = codes.find(item => typeof item === 'number') ?? codes.find(item => typeof item === 'string');
  return `交易無法完成，請稍後再試。${code ? `（錯誤代碼：${String(code).slice(0, 40)}）` : ''}`;
}
