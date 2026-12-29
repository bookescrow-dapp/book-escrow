import { BrowserProvider, getAddress, type Eip1193Provider, type JsonRpcSigner } from 'ethers';
import { chainId, chainName, chainParams } from './config.ts';
import { isUnauthorized } from './errors.ts';

type Injected = Eip1193Provider & { on?: (event: string, listener: (value: never) => void) => void; isMetaMask?: boolean };
interface Announcement { info: { rdns: string; name: string }; provider: Injected }

export const wallet = { account: '', chainId: 0 };

const disconnectedKey = 'book-escrow-disconnected';
const announced = new Map<string, Announcement>();
let bound: Injected | undefined;
let notifyChange: () => void = () => {};

// 瀏覽器裝了多個錢包時，用 EIP-6963 找出 MetaMask；找不到才用 window.ethereum
function injected(): Injected | undefined {
  const fallback = (window as { ethereum?: Injected }).ethereum;
  return announced.get('io.metamask')?.provider ?? fallback ?? announced.values().next().value?.provider;
}

export const hasWallet = () => Boolean(injected());
export const onRightChain = () => wallet.chainId === chainId;

function remember(disconnected: boolean) {
  try {
    if (disconnected) localStorage.setItem(disconnectedKey, '1');
    else localStorage.removeItem(disconnectedKey);
  } catch { /* 無法使用 localStorage 時，重新整理後會自動重新連線 */ }
}

function wasDisconnected() {
  try { return localStorage.getItem(disconnectedKey) === '1'; }
  catch { return false; }
}

async function sync(provider: Injected, accounts: string[]) {
  wallet.account = accounts[0] ? getAddress(accounts[0]) : '';
  wallet.chainId = wallet.account ? Number(await provider.request({ method: 'eth_chainId' })) : 0;
}

// 使用者在錢包裡切換帳號或網路時，畫面要跟著更新
function listen(provider: Injected) {
  if (bound === provider) return;
  bound = provider;
  provider.on?.('accountsChanged', (accounts: string[]) => {
    if (bound !== provider || wasDisconnected()) return;
    void sync(provider, accounts).then(notifyChange, notifyChange);
  });
  provider.on?.('chainChanged', (id: string) => {
    if (bound !== provider || !wallet.account) return;
    wallet.chainId = Number(id);
    notifyChange();
  });
}

// 之前授權過就自動恢復連線，不會跳出錢包視窗
async function restore() {
  const provider = injected();
  if (!provider || wasDisconnected()) return;
  const accounts: string[] = await provider.request({ method: 'eth_accounts' });
  if (injected() !== provider) return; // 等待期間 MetaMask 才出現，改由它恢復連線
  listen(provider);
  await sync(provider, accounts);
  if (wallet.account) notifyChange();
}

export function startWallet(onChange: () => void) {
  notifyChange = onChange;
  window.addEventListener('eip6963:announceProvider', event => {
    const detail = (event as CustomEvent<Announcement>).detail;
    if (!detail?.info?.rdns || !detail.provider) return;
    announced.set(detail.info.rdns, detail);
    if (!wallet.account) void restore().catch(() => {});
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  void restore().catch(() => {});
}

// MetaMask 的帳號授權是分鏈記錄的，要指明 Base Sepolia，帳號才能在這條鏈上送交易
async function requestPermissions(provider: Injected) {
  const chains = onRightChain() ? { 'endowment:permitted-chains': { caveats: [{ type: 'restrictNetworkSwitching', value: [chainParams.chainId] }] } } : {};
  await provider.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {}, ...chains }] });
}

export async function connect(chooseAccount = false) {
  const provider = injected();
  if (!provider) throw new Error('這個瀏覽器沒有安裝 MetaMask。');
  if (chooseAccount) await requestPermissions(provider);
  const accounts: string[] = await provider.request({ method: 'eth_requestAccounts' });
  remember(false);
  listen(provider);
  await sync(provider, accounts);
  notifyChange();
}

export function disconnect() {
  remember(true);
  wallet.account = '';
  wallet.chainId = 0;
  notifyChange();
}

export async function switchChain() {
  const provider = injected();
  if (!provider) throw new Error('這個瀏覽器沒有安裝 MetaMask。');
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chainParams.chainId }] });
  } catch (cause) {
    const error = cause as { code?: number; data?: { originalError?: { code?: number } } };
    // 4902：錢包還沒有這條鏈，請使用者新增
    if (error.code !== 4902 && error.data?.originalError?.code !== 4902) throw cause;
    await provider.request({ method: 'wallet_addEthereumChain', params: [chainParams] });
  }
  wallet.chainId = Number(await provider.request({ method: 'eth_chainId' }));
  if (!onRightChain()) throw new Error(`請在錢包切換到 ${chainName}。`);
  notifyChange();
}

// 每次簽章或送交易前都重新確認網路與帳號，避免用錯錢包
export async function getSigner(expected: string): Promise<JsonRpcSigner> {
  const provider = injected();
  if (!provider || !expected) throw new Error('請先連接 MetaMask。');
  if (Number(await provider.request({ method: 'eth_chainId' })) !== chainId) await switchChain();
  if (wallet.account !== expected) throw new Error('錢包帳號已變更，請重新確認操作。');
  const signer = await new BrowserProvider(provider, chainId).getSigner();
  if (await signer.getAddress() !== expected) throw new Error('錢包帳號已變更，請重新確認操作。');
  return signer;
}

// 請錢包切換到 Base Sepolia 後，MetaMask 可能只新增了網路、沒有把帳號授權給它，
// 簽章和送交易會直接被拒（4100）。這時補要一次授權，再重做一次原本的操作。
// 被拒的請求沒有送出，所以重做不會變成兩筆交易。
export async function withPermission<T>(work: () => Promise<T>, onRequest: () => void = () => {}): Promise<T> {
  try { return await work(); }
  catch (cause) {
    const provider = injected();
    if (!provider || !isUnauthorized(cause)) throw cause;
    onRequest();
    await requestPermissions(provider);
    await sync(provider, await provider.request({ method: 'eth_accounts' }));
    return work();
  }
}
