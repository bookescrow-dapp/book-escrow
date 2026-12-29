import { getAddress, parseEther } from 'ethers';
// QR 相關套件跟主程式一起載入。分開載入的話，網站更新後舊頁面會抓不到檔案
import { toCanvas } from 'qrcode';
import { chainName, contractAddress } from '../chain/config.ts';
import { explain } from '../chain/errors.ts';
import * as escrow from '../chain/escrow.ts';
import type { Intent, Listing, Snapshot } from '../chain/escrow.ts';
import { byteLength, cleanIsbn, encodeInline, imageUrl, ipfsPath, isbnHash, isIsbn, loadInfo, maxUriBytes, parseInfo } from '../chain/metadata.ts';
import { ticketSeconds } from '../chain/ticket.ts';
import * as walletApi from '../chain/wallet.ts';
import { wallet } from '../chain/wallet.ts';
import * as scanner from './scanner.ts';
import * as views from './views.ts';
import { action, escape, eth, form, submit, summary, type InfoState, type View } from './views.ts';

const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector<T>(selector);
const dialog = $<HTMLDialogElement>('.app-dialog')!;
const body = $('.dialog-body', dialog)!;
const toast = $('.toast')!;
const screen = document.body.dataset.page;
const search = $<HTMLInputElement>('#search');
const sort = $<HTMLSelectElement>('#sort');
const favoritesKey = `book-escrow-favorites-${contractAddress}`;
const infoKey = 'book-escrow-info-v1';

let snapshot: Snapshot | undefined;
let loadError = '';
let category = '全部書籍';
let favoritesOnly = false;
let orderFilter = 'all';
let toastTimer = 0;
let qrTimer = 0;
let stopCamera: (() => void) | undefined;
let openTrade: { id: number; status: string; expired: boolean; show: (listing: Listing) => void } | undefined;

// ───────────── 瀏覽器儲存（只存收藏與 IPFS 快取，交易資料一律讀合約） ─────────────

function load<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? '') as T; }
  catch { return fallback; }
}
function store(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* 無法保存時只影響收藏與快取，不影響交易 */ }
}

const savedFavorites = load<unknown>(favoritesKey, []);
let favorites = new Set<number>(Array.isArray(savedFavorites) ? savedFavorites.map(Number) : []);
const infos = new Map<string, InfoState>();
const retryAfter = 60_000; // 公開 gateway 限流通常是暫時的，過一分鐘再試

function infoOf(listing: Listing): InfoState {
  const known = infos.get(listing.uri);
  if (known && !(known.state === 'failed' && listing.uri.startsWith('ipfs://') && Date.now() - known.at > retryAfter)) return known;
  // IPFS 內容由 CID 決定、不會改變，讀過一次就可以留著用
  const cached = load<Record<string, unknown>>(infoKey, {})?.[listing.uri];
  if (cached) {
    try {
      const ready: InfoState = { state: 'ready', info: parseInfo(cached) };
      infos.set(listing.uri, ready);
      return ready;
    } catch { /* 快取損壞就重新讀取 */ }
  }
  infos.set(listing.uri, { state: 'loading' });
  void loadInfo(listing.uri).then(info => {
    infos.set(listing.uri, { state: 'ready', info });
    if (listing.uri.startsWith('ipfs://')) store(infoKey, { ...load<Record<string, unknown>>(infoKey, {}), [listing.uri]: info });
  }, cause => { infos.set(listing.uri, { state: 'failed', message: explain(cause), at: Date.now() }); }).then(render);
  return { state: 'loading' };
}

// ───────────── 畫面 ─────────────

function view(): View {
  if (!snapshot) throw new Error('資料還在讀取中，請稍候再試。');
  return { snapshot, account: wallet.account, rightChain: walletApi.onRightChain(), now: escrow.chainNow(), infoOf };
}

function currentListing(id: string | number): Listing {
  const listing = view().snapshot.listings.find(item => item.id === Number(id));
  if (!listing) throw new Error('找不到這筆上架資料。');
  return listing;
}

// 內容沒變就不重畫，定時更新時才不會打斷使用者的焦點
const painted = new Map<string, string>();
function paint(selector: string, html: string) {
  const target = $(selector);
  if (!target || painted.get(selector) === html) return;
  const focused = document.activeElement instanceof HTMLElement && target.contains(document.activeElement) ? { ...document.activeElement.dataset } : undefined;
  target.innerHTML = html;
  painted.set(selector, html);
  if (focused?.action) Array.from(target.querySelectorAll<HTMLElement>('[data-action]')).find(item => item.dataset.action === focused.action && item.dataset.id === focused.id)?.focus();
}

function renderMarket() {
  paint('[data-categories]', views.categoryChips(category));
  $('[data-action="favorites"]')!.setAttribute('aria-pressed', String(favoritesOnly));
  if (!snapshot) { paint('[data-books]', placeholder()); return; }
  const filter = { category, favoritesOnly, favorites, query: search!.value, sort: sort!.value };
  const items = views.marketItems(view(), filter);
  $('[data-result-count]')!.textContent = `${items.length} 本書籍`;
  paint('[data-books]', views.marketGrid(view(), items, filter));
}

const placeholder = () => loadError
  ? views.empty('暫時讀不到合約資料', escape(loadError), action('reload', '重新讀取', '', 'primary'))
  : views.empty('正在讀取合約資料…', `從 ${chainName} 讀取最新的交易狀態。`);
const connectPrompt = (description: string) => views.empty('請先連接 MetaMask', description, action('wallet', '連接 MetaMask', '', 'primary'));

function renderTransactions() {
  const ready = snapshot && wallet.account;
  paint('[data-account-summary]', ready ? views.accountSummary(view()) : '');
  paint('[data-order-tabs]', ready ? views.orderTabs(orderFilter) : '');
  paint('[data-orders]', !wallet.account ? connectPrompt('連接錢包後，就能看到你買賣的書和待提領款項。') : snapshot ? views.orderList(view(), orderFilter) : placeholder());
}

function render() {
  $('[data-profile]')!.textContent = !wallet.account ? '連接 MetaMask' : walletApi.onRightChain() ? views.short(wallet.account) : '網路不正確';
  $('.button-wallet .wallet-dot')!.classList.toggle('wallet-dot-off', !walletApi.onRightChain());
  if (screen === 'market') renderMarket();
  if (screen === 'transactions') renderTransactions();
  if (screen === 'arbitration') paint('[data-arbitration]', !wallet.account ? connectPrompt('仲裁者連接錢包後，才能查看爭議及裁決。') : snapshot ? views.arbitration(view()) : placeholder());
  updateOpenTrade();
}

// 交易狀態在別處改變（例如賣方剛掃碼完成）時，更新正開著的對話框
function updateOpenTrade() {
  if (!openTrade || !dialog.open || !snapshot) return;
  const listing = snapshot.listings.find(item => item.id === openTrade!.id);
  if (!listing || (listing.status === openTrade.status && views.isExpired(view(), listing) === openTrade.expired)) return;
  const show = openTrade.show;
  if (listing.status === 'completed' && !listing.evidenceHash) notify('面交已確認，款項可以提領了。');
  show(listing);
}

let refreshing: Promise<void> | undefined;
async function read() {
  const account = wallet.account;
  try {
    const next = await escrow.readSnapshot(account);
    if (account !== wallet.account) return; // 讀取途中換了帳號，由新的讀取接手
    snapshot = next;
    loadError = '';
  } catch (cause) { loadError = explain(cause); }
  render();
}
function refresh() {
  refreshing ??= read().finally(() => { refreshing = undefined; });
  return refreshing;
}
// 剛送出交易或換帳號時，等進行中的讀取結束後再讀一次，確保拿到最新資料
async function refreshNow() {
  await refreshing;
  await refresh();
}

function notify(message: string) {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = window.setTimeout(() => { toast.hidden = true; }, 4800);
}

// ───────────── 對話框 ─────────────

function stopDialogWork() {
  window.clearInterval(qrTimer);
  stopCamera?.();
  stopCamera = undefined;
  openTrade = undefined;
}

function open(title: string, markup: string, wide = false) {
  stopDialogWork();
  dialog.classList.toggle('dialog-wide', wide);
  body.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">${title}</h2><button type="button" class="icon-button" aria-label="關閉" data-action="close">×</button></div>${markup}<p class="form-error" role="alert" hidden></p>`;
  if (!dialog.open) dialog.showModal();
  else $('.icon-button', body)?.focus();
}

function close() {
  stopDialogWork();
  if (dialog.open) dialog.close();
}

function showError(cause: unknown) {
  const message = explain(cause);
  const field = dialog.open ? $('.form-error', body) : null;
  if (field) { field.textContent = message; field.hidden = false; }
  else notify(message);
}

function confirm(title: string, description: string, name: string, id: string | number, label: string) {
  open(title, form(name, `${description}<div class="form-footer">${action('close', '取消', '', 'quiet')}${submit(label)}</div>`, id));
}

function follow(listing: Listing, show: (listing: Listing) => void) {
  openTrade = { id: listing.id, status: listing.status, expired: views.isExpired(view(), listing), show };
}

function showOrder(listing: Listing) {
  open(escape(views.titleOf(view(), listing)), views.orderDetail(view(), listing));
  follow(listing, showOrder);
}

async function requireAccount() {
  if (!walletApi.hasWallet()) { open('需要 MetaMask', views.walletDetail({ account: '', rightChain: false }, false)); return false; }
  if (!wallet.account) await walletApi.connect();
  if (!walletApi.onRightChain()) await walletApi.switchChain();
  if (snapshot === undefined) await refresh();
  return Boolean(wallet.account);
}

async function showWallet() {
  if (!wallet.account) { if (await requireAccount()) notify(`已連接 ${views.short(wallet.account)}`); return; }
  open('我的錢包', views.walletDetail({ account: wallet.account, rightChain: walletApi.onRightChain() }, true));
}

async function showQr(id: string) {
  const listing = currentListing(id);
  notify('請在 MetaMask 簽署面交碼，不需要手續費。');
  const ticket = await escrow.createTicket(listing);
  const canvas = await toCanvas(ticket.code, { width: 560, margin: 2, errorCorrectionLevel: 'M' });
  open('買方面交碼', `<p class="dialog-description">確認書況沒問題後，再讓賣方掃描。賣方送出後就會放款，${ticketSeconds} 秒內有效。</p><div class="qr-panel"><img width="280" height="280" alt="交易面交 QR Code" data-qr src="${canvas.toDataURL()}" /><span data-qr-timer class="status status-green" role="timer"></span></div><label class="code-label">面交碼<input type="text" data-ticket-code readonly value="${escape(ticket.code)}" /></label><div class="form-footer">${action('copy-qr', '複製面交碼', id)}${action('show-qr', '重新產生', id, 'primary')}</div>`);
  follow(listing, showOrder);
  let ticks = 0;
  const tick = () => {
    const seconds = Math.max(0, ticket.deadline - escrow.chainNow());
    $('[data-qr-timer]', body)!.textContent = seconds ? `剩餘 ${seconds} 秒` : '面交碼已過期';
    if (seconds) {
      if (++ticks % 4 === 0) void refresh(); // 賣方一確認，買方畫面就會更新
      return;
    }
    window.clearInterval(qrTimer);
    $('[data-qr]', body)!.hidden = true;
    $('.code-label', body)!.hidden = true;
    $('[data-action="copy-qr"]', body)!.hidden = true;
  };
  qrTimer = window.setInterval(tick, 1000);
  tick();
}

function showScanner(id: string) {
  const listing = currentListing(id);
  open('掃碼確認面交', form('accept', `<p class="dialog-description">掃描買方的面交碼、選擇 QR 圖片，或貼上完整面交碼。</p><video class="scanner-video" data-camera autoplay playsinline muted hidden></video><div class="action-row">${action('camera', '開啟相機')}<label class="button button-secondary file-button">選擇 QR 圖片<input type="file" accept="image/*" data-qr-file /></label></div><p class="field-hint" data-camera-status aria-live="polite"></p><label>面交碼<input name="code" required maxlength="400" autocomplete="off" placeholder='{"listingId":…}' /></label><div class="form-footer">${submit('確認面交與放款')}</div>`, id));
  follow(listing, showOrder);
}

function decoded(value: string) {
  const input = $<HTMLInputElement>('[name="code"]', body);
  const status = $('[data-camera-status]', body);
  if (input) input.value = value;
  if (status) status.textContent = '已讀到面交碼，請確認放款。';
}

async function openCamera() {
  const video = $<HTMLVideoElement>('[data-camera]', body);
  if (!video || stopCamera) return;
  $('[data-camera-status]', body)!.textContent = '將買方的 QR Code 對準相機。';
  stopCamera = await scanner.startCamera(video, value => { stopCamera = undefined; decoded(value); });
}

async function copyTicket() {
  const input = $<HTMLInputElement>('[data-ticket-code]', body)!;
  input.select();
  try { await navigator.clipboard.writeText(input.value); notify('已複製面交碼。'); }
  catch { throw new Error('無法自動複製，面交碼已選取，請手動複製。'); }
}

function showBuy(id: string) {
  const listing = currentListing(id);
  confirm('確認託管付款', `<p class="dialog-description">購買《${escape(views.titleOf(view(), listing))}》，書款與保證金會鎖在合約裡，面交確認後才放款。</p>${summary([['書款', eth(listing.price)], ['買方保證金', eth(listing.buyerDeposit)], ['合計', `<strong class="price">${eth(listing.price + listing.buyerDeposit)}</strong>`]])}`, 'buy', id, '用 MetaMask 付款');
}

function showSettings() {
  const { params } = view().snapshot;
  open('調整交易參數', form('settings', `<p class="dialog-description">只影響之後上架的書，已上架的交易沿用原本的設定。</p><label>面交期限（分鐘）<input name="minutes" type="number" min="1" max="43200" step="1" value="${Math.max(1, Math.round(params.period / 60))}" required /></label><div class="form-row"><label>賣方保證金（ETH）<input name="sellerDeposit" inputmode="decimal" value="${eth(params.sellerDeposit).slice(0, -4)}" required /></label><label>買方保證金（ETH）<input name="buyerDeposit" inputmode="decimal" value="${eth(params.buyerDeposit).slice(0, -4)}" required /></label></div><label>買方同時進行中的交易上限<input name="maxTrades" type="number" min="1" max="100" value="${params.maxTrades}" required /></label><div class="form-footer">${submit('儲存變更')}</div>`));
}

// ───────────── 按鈕 ─────────────

const actions: Record<string, (id: string) => unknown> = {
  wallet: showWallet,
  close,
  reload: refreshNow,
  disconnect: () => { close(); walletApi.disconnect(); },
  'switch-account': async () => { await walletApi.connect(true); close(); },
  'switch-chain': async () => { await walletApi.switchChain(); close(); },
  new: async () => { if (await requireAccount()) { open('上架書籍', views.listingForm(view().snapshot.params.sellerDeposit)); updateSize(); } },
  category: id => { category = id; render(); },
  favorites: () => { favoritesOnly = !favoritesOnly; render(); },
  favorite: id => {
    const next = new Set(favorites);
    if (!next.delete(Number(id))) next.add(Number(id));
    favorites = next;
    store(favoritesKey, [...next]);
    render();
  },
  'reset-filters': () => { category = '全部書籍'; favoritesOnly = false; search!.value = ''; sort!.value = 'recent'; render(); search!.focus(); },
  'order-filter': id => { orderFilter = id; render(); },
  book: id => { const listing = currentListing(id); open(escape(views.titleOf(view(), listing)), views.bookDetail(view(), listing), true); },
  order: id => showOrder(currentListing(id)),
  case: id => { const listing = currentListing(id); open(escape(views.titleOf(view(), listing)), views.caseDetail(view(), listing), true); },
  'show-qr': showQr,
  'scan-qr': showScanner,
  camera: openCamera,
  'copy-qr': copyTicket,
  'buy-prompt': async id => { if (await requireAccount()) showBuy(id); },
  settings: showSettings,
  arbiters: () => open('指派仲裁者', form('arbiter', `<p class="dialog-description">仲裁者只能裁決爭議中的交易。請指派不參與買賣的錢包。</p><label>錢包地址<input name="address" required maxlength="42" placeholder="0x…" autocomplete="off" /></label><label>動作<select name="mode"><option value="grant">指派為仲裁者</option><option value="revoke">撤銷仲裁者</option></select></label><div class="form-footer">${submit('送出')}</div>`)),
  delist: id => confirm('下架書籍', '<p class="dialog-description">書籍會從市集移除，賣方保證金可從我的交易提領。</p>', 'delist', id, '確認下架'),
  refund: id => confirm('申請逾期退款', '<p class="dialog-description">書款與雙方保證金都會退給你，完成後可從我的交易提領。</p>', 'refund', id, '確認申請退款'),
  withdraw: () => confirm('提領款項', `<p class="dialog-description">將 ${eth(view().snapshot.account.credit)} 從合約轉到目前的錢包。</p>`, 'withdraw', '', '確認提領'),
  dispute: id => open('提出書況爭議', form('dispute', `<p class="dialog-description">送出後交易會凍結，由仲裁者裁決。敗方會失去保證金。</p><label>書況照片<input type="file" name="evidence" /></label><label>或文字說明<textarea name="reason" rows="3" maxlength="400" placeholder="沒有照片時填寫，例如：內頁有缺漏"></textarea></label><p class="field-hint">鏈上只會記錄證據的雜湊值。請保留原始檔案或文字，另外提供給仲裁者比對。</p><div class="form-footer">${submit('送出爭議')}</div>`, id)),
  'ruling-buyer': id => confirm('裁定退款給買方', '<p class="dialog-description">書款與雙方保證金都會給買方，裁決後無法更改。</p>', 'ruling-buyer', id, '確認裁決'),
  'ruling-seller': id => confirm('裁定放款給賣方', '<p class="dialog-description">書款與雙方保證金都會給賣方，裁決後無法更改。</p>', 'ruling-seller', id, '確認裁決'),
};

// ───────────── 表單 ─────────────

const field = (data: FormData, name: string) => String(data.get(name) ?? '').trim();

function amount(value: string, label: string, allowZero = false): bigint {
  if (!/^\d+(\.\d{1,18})?$/.test(value)) throw new Error(`${label}請填數字，最多 18 位小數。`);
  const parsed = parseEther(value);
  if (!allowZero && parsed === 0n) throw new Error(`${label}必須大於 0。`);
  return parsed;
}

const inlineUri = (data: FormData) => encodeInline({
  title: field(data, 'title'), isbn: cleanIsbn(field(data, 'isbn')), condition: field(data, 'condition'), category: field(data, 'category'),
  author: field(data, 'author'), note: field(data, 'note'), image: field(data, 'image'),
});

async function listingFrom(data: FormData) {
  const uri = field(data, 'uri');
  if (uri) {
    if (!ipfsPath(uri)) throw new Error('metadataURI 要是有效的 ipfs:// 網址。');
    const info = await loadInfo(uri);
    if (!info.isbn) throw new Error('IPFS 上的書籍 JSON 缺少 isbn 欄位。');
    return { uri, hash: isbnHash(cleanIsbn(info.isbn)) };
  }
  const isbn = cleanIsbn(field(data, 'isbn'));
  if (!field(data, 'title')) throw new Error('請填寫書名。');
  if (!isIsbn(isbn)) throw new Error('ISBN 要是 10 或 13 碼。');
  if (field(data, 'image') && !ipfsPath(field(data, 'image'))) throw new Error('照片要是有效的 ipfs:// 網址。');
  const inline = inlineUri(data);
  if (byteLength(inline) > maxUriBytes) throw new Error(`書籍資料超過 ${maxUriBytes} bytes，請縮短書況描述或作者。`);
  return { uri: inline, hash: isbnHash(isbn) };
}

function updateSize() {
  const target = $<HTMLFormElement>('form[data-form="listing"]', body);
  if (!target) return;
  const used = byteLength(inlineUri(new FormData(target)));
  $('[data-size]', target)!.textContent = `書籍資料會寫入合約，已使用 ${used} / ${maxUriBytes} bytes${used > maxUriBytes ? '，請縮短內容' : ''}。`;
}

async function sendDispute(data: FormData, id: string, intent: Intent) {
  const file = data.get('evidence');
  const reason = field(data, 'reason');
  const evidence = file instanceof File && file.size > 0 ? file : reason;
  if (!evidence) throw new Error('請附上照片或填寫說明。');
  await escrow.raiseDispute(currentListing(id), await escrow.evidenceHash(evidence), intent);
}

// 每個表單送出後執行的合約操作，回傳成功訊息
const submissions: Record<string, (data: FormData, id: string, intent: Intent) => Promise<string>> = {
  listing: async (data, _id, intent) => {
    const price = amount(field(data, 'price'), '售價');
    intent.progress('正在準備書籍資料…');
    const { uri, hash } = await listingFrom(data);
    await escrow.listBook(hash, uri, price, BigInt(field(data, 'deposit')), intent);
    return '書籍已上架。';
  },
  buy: async (_data, id, intent) => { await escrow.buyBook(currentListing(id), intent); return '託管付款完成，可在我的交易確認進度。'; },
  delist: async (_data, id, intent) => { await escrow.cancelListing(currentListing(id), intent); return '書籍已下架，保證金可提領。'; },
  accept: async (data, id, intent) => { await escrow.confirmDelivery(currentListing(id), field(data, 'code'), intent); return '已確認面交，款項已可提領。'; },
  refund: async (_data, id, intent) => { await escrow.claimRefund(currentListing(id), intent); return '退款完成，款項已可提領。'; },
  dispute: async (data, id, intent) => { await sendDispute(data, id, intent); return '已送出，等待仲裁者處理。'; },
  'ruling-buyer': async (_data, id, intent) => { await escrow.resolveDispute(currentListing(id), true, intent); return '已裁決退款給買方。'; },
  'ruling-seller': async (_data, id, intent) => { await escrow.resolveDispute(currentListing(id), false, intent); return '已裁決放款給賣方。'; },
  withdraw: async (_data, _id, intent) => { await escrow.withdraw(intent); return '款項已轉到你的錢包。'; },
  settings: async (data, _id, intent) => {
    const minutes = Number(field(data, 'minutes'));
    const maxTrades = Number(field(data, 'maxTrades'));
    if (![minutes, maxTrades].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error('期限與交易上限要是大於 0 的整數。');
    await escrow.setParams({ sellerDeposit: amount(field(data, 'sellerDeposit'), '賣方保證金', true), buyerDeposit: amount(field(data, 'buyerDeposit'), '買方保證金', true), period: minutes * 60, maxTrades }, intent);
    return '交易參數已更新。';
  },
  arbiter: async (data, _id, intent) => {
    let address: string;
    try { address = getAddress(field(data, 'address')); }
    catch { throw new Error('錢包地址格式不正確。'); }
    const grant = field(data, 'mode') === 'grant';
    await escrow.setArbiter(address, grant, intent);
    return grant ? `已指派 ${views.short(address)} 為仲裁者。` : `已撤銷 ${views.short(address)} 的仲裁者身分。`;
  },
};

const pending = new Set<string>();

async function onSubmit(target: HTMLFormElement) {
  const run = submissions[target.dataset.form ?? ''];
  if (!run) throw new Error('目前無法送出。');
  const status = $('[data-progress]', target)!;
  const failure = $('.form-error', body);
  if (failure) failure.hidden = true;
  // 關掉視窗再重開也不能重複送出同一個操作
  const key = `${target.dataset.form}:${target.dataset.id}`;
  if (pending.has(key)) throw new Error('上一次的操作還在處理中，請先到 MetaMask 確認或取消。');
  pending.add(key);
  const intent: Intent = { account: wallet.account, progress: text => { status.textContent = text; } };
  openTrade = undefined; // 送出期間不要因為定時更新而換掉表單
  try {
    const message = await run(new FormData(target), target.dataset.id ?? '', intent);
    await refreshNow();
    if (target.isConnected) close(); // 使用者可能已經關掉、改開別的視窗
    notify(message);
  } finally {
    pending.delete(key);
    status.textContent = '';
  }
}

async function compareEvidence(input: File | string) {
  const expected = $('[data-evidence-hash]', body)?.textContent;
  const result = $('[data-evidence-result]', body);
  if (!expected || !result) return;
  if (!input) { result.textContent = ''; return; }
  result.textContent = await escrow.evidenceHash(input) === expected ? '✓ 與鏈上雜湊一致，是當事人送出的原始證據。' : '✗ 與鏈上雜湊不同。';
}

// ───────────── 事件 ─────────────

const guard = (work: () => unknown) => { void Promise.resolve().then(work).catch(showError); };

dialog.addEventListener('close', stopDialogWork);
document.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-action]') : null;
  const run = target && actions[target.dataset.action ?? ''];
  if (!target || !run || target.disabled) return;
  target.disabled = true; // 等錢包回應時避免重複點擊
  void Promise.resolve().then(() => run(target.dataset.id ?? '')).catch(showError).finally(() => { target.disabled = false; });
});
document.addEventListener('submit', event => {
  const target = event.target;
  if (!(target instanceof HTMLFormElement) || !target.dataset.form) return;
  event.preventDefault();
  const button = $<HTMLButtonElement>('[type="submit"]', target);
  if (!button || button.disabled) return;
  button.disabled = true;
  void onSubmit(target).catch(cause => { if (target.isConnected) showError(cause); else notify(explain(cause)); }).finally(() => { button.disabled = false; });
});
document.addEventListener('change', event => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.files?.[0]) return;
  const file = input.files[0];
  if (input.hasAttribute('data-evidence-file')) guard(() => compareEvidence(file));
  if (input.hasAttribute('data-qr-file')) {
    guard(async () => decoded(await scanner.scanFile(file)));
    input.value = '';
  }
});
document.addEventListener('input', event => {
  const input = event.target;
  if (!(input instanceof Element)) return;
  if (input instanceof HTMLTextAreaElement && input.hasAttribute('data-evidence-text')) guard(() => compareEvidence(input.value.trim()));
  if (input.closest('form[data-form="listing"]')) updateSize();
});
// 某個 IPFS gateway 讀不到照片時，換下一個
document.addEventListener('error', event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.dataset.ipfs) return;
  const attempt = Number(image.dataset.attempt) + 1;
  image.dataset.attempt = String(attempt);
  const next = imageUrl(image.dataset.ipfs, attempt);
  if (next) image.src = next;
}, true);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
window.setInterval(() => { if (!document.hidden) void refresh(); }, 15_000);
search?.addEventListener('input', render);
sort?.addEventListener('change', render);

let lastAccount = '';
walletApi.startWallet(() => {
  if (wallet.account !== lastAccount) {
    lastAccount = wallet.account;
    close();
    snapshot = snapshot && { ...snapshot, account: { credit: 0n, isArbiter: false, isAdmin: false } }; // 先清掉前一個帳號的資料
  }
  render();
  void refreshNow();
});
render();
void refresh();
