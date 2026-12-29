import { Contract, JsonRpcProvider, ZeroHash, id, type TransactionReceipt, type TransactionResponse } from 'ethers';
import { abi } from './abi.ts';
import { chainId, chainName, contractAddress, rpcUrl } from './config.ts';
import { toListing, type Listing, type RawListing } from './listing.ts';
import { checkTicket, confirmDomain, confirmTypes, decodeTicket, encodeTicket, ticketSeconds } from './ticket.ts';
import { getSigner, wallet, withPermission } from './wallet.ts';

export type { Listing, Status } from './listing.ts';

export interface Params { sellerDeposit: bigint; buyerDeposit: bigint; period: number; maxTrades: number }
export interface Account { credit: bigint; isArbiter: boolean; isAdmin: boolean }
export interface Snapshot { listings: Listing[]; params: Params; account: Account; clockOffset: number }

const arbiterRole = id('ARBITER_ROLE');
const adminRole = ZeroHash; // OpenZeppelin 的 DEFAULT_ADMIN_ROLE
const pageSize = 50; // 合約的 MAX_BATCH

// 讀取一律走公開 RPC，沒有錢包也能逛市集
const provider = new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true });
const reader = new Contract(contractAddress, abi, provider);
const domain = confirmDomain(chainId, contractAddress);
let clockOffset = 0;

// 期限由區塊時間判斷，所以前端也用鏈上時間，不受使用者電腦時鐘影響
export const chainNow = () => Math.floor(Date.now() / 1000) + clockOffset;

async function readListings(): Promise<Listing[]> {
  const total = Number(await reader.nextListingId!());
  const starts = Array.from({ length: Math.ceil(total / pageSize) }, (_, page) => page * pageSize);
  const pages = await Promise.all(starts.map(start => reader.getListings!(start, pageSize) as Promise<RawListing[]>));
  return pages.flatMap((page, index) => Array.from(page, (raw, i) => toListing(raw, starts[index]! + i)));
}

async function readParams(): Promise<Params> {
  const [sellerDeposit, buyerDeposit, period, maxTrades] = await Promise.all([
    reader.sellerDepositAmount!(), reader.buyerDepositAmount!(), reader.deliveryPeriod!(), reader.maxActiveTrades!(),
  ]);
  return { sellerDeposit, buyerDeposit, period: Number(period), maxTrades: Number(maxTrades) };
}

async function readAccount(account: string): Promise<Account> {
  if (!account) return { credit: 0n, isArbiter: false, isAdmin: false };
  const [credit, isArbiter, isAdmin] = await Promise.all([
    reader.pendingWithdrawals!(account), reader.hasRole!(arbiterRole, account), reader.hasRole!(adminRole, account),
  ]);
  return { credit, isArbiter, isAdmin };
}

export async function readSnapshot(account: string): Promise<Snapshot> {
  const [listings, params, details, block] = await Promise.all([readListings(), readParams(), readAccount(account), provider.getBlock('latest')]);
  if (block) clockOffset = block.timestamp - Math.floor(Date.now() / 1000);
  return { listings, params, account: details, clockOffset };
}

// 使用者按下送出時的帳號與進度回報；送交易前會確認錢包仍是同一個帳號
export interface Intent { account: string; progress: (message: string) => void }

async function mined(transaction: TransactionResponse): Promise<TransactionReceipt> {
  try {
    const receipt = await transaction.wait(1, 120_000);
    if (receipt) return receipt;
  } catch (cause) {
    const error = cause as { code?: string; cancelled?: boolean; receipt?: TransactionReceipt };
    // 使用者在 MetaMask 按「加速」時交易雜湊會改變，但結果是成功的
    if (error.code === 'TRANSACTION_REPLACED' && !error.cancelled && error.receipt?.status === 1) return error.receipt;
    if (error.code === 'TRANSACTION_REPLACED') throw new Error('這筆交易已在錢包取消。');
    if (error.code === 'CALL_EXCEPTION') throw new Error('交易已上鏈但執行失敗，款項沒有變動，請重新整理後再試。');
  }
  throw new Error('交易已送出，但還沒確認上鏈。請先不要重送，到 MetaMask 查看這筆交易的結果。');
}

// 公開 RPC 可能比錢包的節點慢，等它追上再讀，畫面才不會顯示舊資料。
// 這時交易已經成功，查詢失敗也不能讓使用者以為交易失敗。
async function catchUp(blockNumber: number) {
  for (let i = 0; i < 10; i += 1) {
    if (await provider.getBlockNumber().catch(() => 0) >= blockNumber) return;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

// 送出交易：先模擬一次取得明確的失敗原因，再請錢包確認，最後等上鏈
async function send(method: string, args: unknown[], value: bigint, { account, progress }: Intent): Promise<TransactionReceipt> {
  progress('正在檢查交易…');
  const signer = await getSigner(account);
  await reader.getFunction(method).staticCall(...args, { from: signer.address, value });
  progress('請在 MetaMask 確認交易…');
  const transaction: TransactionResponse = await withPermission(
    async () => (reader.connect(await getSigner(account)) as Contract).getFunction(method).send(...args, { value }),
    () => progress(`請在 MetaMask 允許這個帳號使用 ${chainName}，接著再確認交易…`),
  );
  progress('交易已送出，等待上鏈…');
  const receipt = await mined(transaction);
  await catchUp(receipt.blockNumber);
  return receipt;
}

export const listBook = (isbnHash: string, uri: string, price: bigint, deposit: bigint, intent: Intent) => send('listBook', [isbnHash, uri, price], deposit, intent);
export const buyBook = (listing: Listing, intent: Intent) => send('buyBook', [listing.id], listing.price + listing.buyerDeposit, intent);
export const cancelListing = (listing: Listing, intent: Intent) => send('cancelListing', [listing.id], 0n, intent);
export const claimRefund = (listing: Listing, intent: Intent) => send('claimTimeoutRefund', [listing.id], 0n, intent);
export const raiseDispute = (listing: Listing, evidenceHash: string, intent: Intent) => send('raiseDispute', [listing.id, evidenceHash], 0n, intent);
export const resolveDispute = (listing: Listing, refundBuyer: boolean, intent: Intent) => send('resolveDispute', [listing.id, refundBuyer], 0n, intent);
export const withdraw = (intent: Intent) => send('withdraw', [], 0n, intent);
export const setParams = (params: Params, intent: Intent) => send('setParams', [params.sellerDeposit, params.buyerDeposit, params.period, params.maxTrades], 0n, intent);
export const setArbiter = (address: string, enabled: boolean, intent: Intent) => send(enabled ? 'grantRole' : 'revokeRole', [arbiterRole, address], 0n, intent);

// 買方：簽一張 60 秒內有效的面交碼，簽章不用手續費
export async function createTicket(listing: Listing) {
  const signer = await getSigner(wallet.account);
  if (signer.address !== listing.buyer || listing.status !== 'paid') throw new Error('目前無法產生面交碼。');
  // 期限在每次簽章前才計算，補授權花掉的時間不會吃掉 60 秒
  const { deadline, signature } = await withPermission(async () => {
    const current = await getSigner(listing.buyer);
    const until = chainNow() + ticketSeconds;
    return { deadline: until, signature: await current.signTypedData(domain, confirmTypes, { listingId: listing.id, buyer: listing.buyer, deadline: until }) };
  });
  return { code: encodeTicket({ listingId: listing.id, deadline, signature }), deadline };
}

// 賣方：提交買方的面交碼
export async function confirmDelivery(listing: Listing, code: string, intent: Intent) {
  const ticket = decodeTicket(code);
  checkTicket(ticket, { listingId: listing.id, buyer: listing.buyer, now: chainNow() }, domain);
  return send('confirmDelivery', [listing.id, ticket.deadline, ticket.signature], 0n, intent);
}

export async function evidenceHash(input: File | string): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : await input.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `0x${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
