import { formatEther } from 'ethers';
import { chainId, chainName, explorer } from '../chain/config.ts';
import type { Listing, Snapshot, Status } from '../chain/escrow.ts';
import { categories, conditions, cleanIsbn, imageUrl, isbnHash, maxUriBytes, type BookInfo } from '../chain/metadata.ts';

export type InfoState = { state: 'loading' } | { state: 'failed'; message: string; at: number } | { state: 'ready'; info: BookInfo };

// 畫面只依據這份資料產生，不自己存取錢包或合約
export interface View {
  snapshot: Snapshot;
  account: string;
  rightChain: boolean;
  now: number;
  infoOf: (listing: Listing) => InfoState;
}
export interface MarketFilter { category: string; query: string; sort: string; favoritesOnly: boolean; favorites: Set<number> }

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (value: string) => value.replace(/[&<>"']/g, character => escapes[character]!);
export const eth = (amount: bigint) => `${formatEther(amount).replace(/\.0$/, '')} ETH`;
export const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
export const date = (seconds: number) => new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(seconds * 1000);
export const duration = (seconds: number) => seconds % 86_400 === 0 ? `${seconds / 86_400} 天` : seconds % 3600 === 0 ? `${seconds / 3600} 小時` : `${Number((seconds / 60).toFixed(1))} 分鐘`;

export const action = (name: string, label: string, id: number | string = '', kind = 'secondary') => `<button type="button" class="button button-${kind}" data-action="${name}" data-id="${id}">${label}</button>`;
export const submit = (label: string) => `<button class="button button-primary" type="submit">${label}</button>`;
export const form = (name: string, content: string, id: number | string = '') => `<form class="dialog-form" data-form="${name}" data-id="${id}">${content}<p class="field-hint" data-progress role="status"></p></form>`;
export const summary = (rows: [string, string][]) => `<dl class="details-list">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
export const empty = (title: string, description: string, item = '') => `<div class="empty-state"><h3>${title}</h3><p>${description}</p>${item}</div>`;
const pill = (label: string, kind = 'neutral') => `<span class="status status-${kind}">${escape(label)}</span>`;
const currency = (price: bigint) => `<strong class="price">${eth(price)}</strong>`;
const options = (values: readonly string[]) => values.map(value => `<option value="${value}">${value}</option>`).join('');
const external = (path: string, label: string) => chainId === 84532 ? `<a class="text-link" href="${explorer}/${path}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
export const addressLink = (address: string) => external(`address/${address}`, short(address));

const same = (a: string, b: string) => Boolean(a) && a === b;
export const isSeller = (view: View, listing: Listing) => same(view.account, listing.seller);
export const isBuyer = (view: View, listing: Listing) => same(view.account, listing.buyer);
export const isExpired = (view: View, listing: Listing) => listing.status === 'paid' && view.now > listing.deadline;
const isTrade = (listing: Listing) => listing.status !== 'listed' && listing.status !== 'cancelled';
const wasDisputed = (listing: Listing) => listing.status === 'disputed' || Boolean(listing.evidenceHash);

export function titleOf(view: View, listing: Listing) {
  const book = view.infoOf(listing);
  return book.state === 'ready' ? book.info.title : `書籍 #${listing.id}`;
}

function cover(view: View, listing: Listing, compact = false) {
  const book = view.infoOf(listing);
  const size = compact ? ' cover-compact' : '';
  const title = titleOf(view, listing);
  const photo = book.state === 'ready' ? imageUrl(book.info.image) : '';
  if (photo && book.state === 'ready') return `<div class="cover-wrap cover-photo${size}"><img src="${escape(photo)}" data-ipfs="${escape(book.info.image)}" data-attempt="0" referrerpolicy="no-referrer" alt="${escape(title)}書況照片" /></div>`;
  return `<div class="cover-wrap color-${listing.id % 6}${size}" aria-hidden="true"><div class="cover"><span class="cover-category">${book.state === 'ready' ? escape(book.info.category) : ''}</span><strong>${escape(title)}</strong><span class="cover-art"></span><span class="cover-footer">BOOKESCROW</span></div></div>`;
}

const statusNames: Record<Status, string> = { listed: '已上架', paid: '待面交', completed: '已完成', refunded: '已退款', disputed: '爭議處理中', cancelled: '已下架' };
function stage(view: View, listing: Listing) {
  if (isExpired(view, listing)) return pill('已逾期', 'amber');
  const kind = listing.status === 'disputed' ? 'amber' : listing.status === 'refunded' || listing.status === 'cancelled' ? 'neutral' : 'green';
  return pill(statusNames[listing.status], kind);
}

// ───────────── 市集 ─────────────

export function marketItems(view: View, filter: MarketFilter) {
  const query = filter.query.trim().toLowerCase();
  const items = view.snapshot.listings.filter(listing => {
    if (listing.status !== 'listed' || (filter.favoritesOnly && !filter.favorites.has(listing.id))) return false;
    const book = view.infoOf(listing);
    const info = book.state === 'ready' ? book.info : undefined;
    if (filter.category !== '全部書籍' && info?.category !== filter.category) return false;
    return !query || [titleOf(view, listing), info?.author ?? '', info?.isbn ?? ''].some(field => field.toLowerCase().includes(query));
  });
  const byPrice = (a: Listing, b: Listing) => a.price < b.price ? -1 : a.price > b.price ? 1 : 0;
  return items.sort((a, b) => filter.sort === 'low' ? byPrice(a, b) : filter.sort === 'high' ? byPrice(b, a) : b.id - a.id);
}

export const categoryChips = (active: string) => ['全部書籍', ...categories].map(item => `<button type="button" class="chip" data-action="category" data-id="${item}" aria-pressed="${item === active}">${item}</button>`).join('');

function bookCard(view: View, listing: Listing, favorite: boolean) {
  const book = view.infoOf(listing);
  const title = escape(titleOf(view, listing));
  const condition = book.state === 'ready' ? book.info.condition : '';
  const detail = book.state === 'ready' ? book.info.author || `賣方 ${short(listing.seller)}` : book.state === 'loading' ? '正在讀取書籍資料…' : book.message;
  return `<article class="book-card">
    <button type="button" class="book-image-button" data-action="book" data-id="${listing.id}" aria-label="查看${title}">${cover(view, listing)}</button>
    <button type="button" class="favorite-button" data-action="favorite" data-id="${listing.id}" aria-label="收藏${title}" aria-pressed="${favorite}">${favorite ? '♥' : '♡'}</button>
    <div class="book-details"><div class="book-meta">${condition ? pill(condition, condition === '近全新' ? 'green' : condition === '良好' ? 'neutral' : 'amber') : ''}<span>${book.state === 'ready' ? escape(book.info.category) : `#${listing.id}`}</span></div>
    <h3><button type="button" class="book-title" data-action="book" data-id="${listing.id}">${title}</button></h3>
    <p>${escape(detail)}</p>
    <div class="card-bottom">${currency(listing.price)}<button type="button" class="round-link" data-action="book" data-id="${listing.id}" aria-label="查看${title}">↗</button></div></div>
  </article>`;
}

export function marketGrid(view: View, items: Listing[], filter: MarketFilter) {
  if (items.length) return items.map(listing => bookCard(view, listing, filter.favorites.has(listing.id))).join('');
  if (!view.snapshot.listings.some(listing => listing.status === 'listed')) return empty('目前沒有上架中的書', '成為第一個上架教科書的人。', action('new', '上架書籍', '', 'primary'));
  return empty('找不到符合條件的書', '試著更換搜尋關鍵字或分類。', action('reset-filters', '顯示全部書籍'));
}

// ───────────── 我的交易 ─────────────

function orderActions(view: View, listing: Listing): string {
  if (listing.status !== 'paid') return '';
  const buyer = isBuyer(view, listing);
  if (!buyer && !isSeller(view, listing)) return '';
  if (isExpired(view, listing)) return buyer ? action('refund', '申請退款', listing.id, 'primary') : '';
  return (buyer ? action('show-qr', '顯示面交碼', listing.id, 'primary') : action('scan-qr', '掃碼確認面交', listing.id, 'primary'))
    + action('dispute', '提出爭議', listing.id, 'quiet');
}

function orderCard(view: View, listing: Listing, line: string, buttons: string, meta: string) {
  return `<article class="order-card"><div class="order-info">${cover(view, listing, true)}<div><div class="order-meta">${stage(view, listing)}<span>${meta}</span></div><h3>${escape(titleOf(view, listing))}</h3><p>${line}</p></div></div><div class="order-right">${currency(listing.price)}<div class="action-row">${buttons}</div></div></article>`;
}

export function accountSummary(view: View) {
  const { listings, account } = view.snapshot;
  const mine = listings.filter(listing => isBuyer(view, listing) || isSeller(view, listing));
  const active = mine.filter(listing => listing.status === 'paid' || listing.status === 'disputed').length;
  const onSale = mine.filter(listing => listing.status === 'listed').length;
  return `<div class="summary-grid">
    <div class="summary-card summary-accent"><span>待提領款項</span><strong class="amount">${eth(account.credit)}</strong>${account.credit ? action('withdraw', '提領到錢包', '', 'light') : '<small>完成交易後，款項會顯示在這裡。</small>'}</div>
    <div class="summary-card"><span>進行中交易</span><strong>${active}</strong><small>待面交及爭議中的交易</small></div>
    <div class="summary-card"><span>上架中的書</span><strong>${onSale}</strong><small>尚未售出的教科書</small></div>
  </div>`;
}

export const orderTabs = (active: string) => [['all', '全部交易'], ['buyer', '我購買的'], ['seller', '我出售的'], ['listings', '我上架的']]
  .map(([id, label]) => `<button type="button" class="chip" data-action="order-filter" data-id="${id}" aria-pressed="${active === id}">${label}</button>`).join('');

export function orderList(view: View, filter: string) {
  const newest = [...view.snapshot.listings].reverse();
  const cards = filter === 'listings'
    ? newest.filter(listing => isSeller(view, listing) && listing.status === 'listed').map(listing => orderCard(view, listing, `賣方保證金 ${eth(listing.sellerDeposit)}`, action('book', '查看書籍', listing.id) + action('delist', '下架', listing.id, 'quiet'), `#${listing.id}`))
    : newest.filter(listing => isTrade(listing) && ((filter !== 'seller' && isBuyer(view, listing)) || (filter !== 'buyer' && isSeller(view, listing)))).map(listing => orderCard(
      view, listing, listing.status === 'paid' ? `面交期限 ${date(listing.deadline)}` : `付款時間 ${date(listing.paidAt)}`,
      action('order', '交易詳情', listing.id) + orderActions(view, listing), `${isBuyer(view, listing) ? '買方' : '賣方'} · #${listing.id}`));
  return cards.length ? cards.join('') : empty('這裡還沒有資料', '上架或購買教科書後，就能在這裡管理。', `<a href="${import.meta.env.BASE_URL}" class="button button-secondary">前往市集</a>`);
}

// ───────────── 仲裁後台 ─────────────

export function arbitration(view: View) {
  const { account, params, listings } = view.snapshot;
  const settings = account.isAdmin ? action('settings', '調整交易參數', '', 'quiet') + action('arbiters', '指派仲裁者', '', 'quiet') : '';
  const cases = [...listings].reverse().filter(wasDisputed);
  const pending = cases.filter(listing => listing.status === 'disputed').length;
  const summaryCards = `<div class="summary-grid arbitration-summary"><div class="summary-card summary-accent"><span>待處理爭議</span><strong>${pending}</strong></div><div class="summary-card"><span>已裁決案件</span><strong>${cases.length - pending}</strong></div><div class="summary-card"><span>新交易面交期限</span><strong>${duration(params.period)}</strong><div class="action-row">${settings}</div></div></div>`;
  if (!account.isArbiter) return `${account.isAdmin ? summaryCards : ''}<div class="workspace-section">${empty('這個錢包不是仲裁者', account.isAdmin ? '你是合約管理者，可以指派仲裁者（也可以指派自己）。' : '只有合約指派的仲裁者能查看爭議及裁決。', action('wallet', '切換錢包帳號', '', 'primary'))}</div>`;
  const cards = cases.map(listing => orderCard(view, listing, `證據雜湊 <code>${listing.evidenceHash.slice(0, 18)}…</code>`, action('case', listing.status === 'disputed' ? '查看案件' : '裁決詳情', listing.id, 'primary'), `#${listing.id}`));
  return `${summaryCards}<section class="workspace-section" aria-labelledby="cases-title"><div class="section-heading"><div><h2 id="cases-title">爭議案件</h2></div></div><div class="order-list">${cards.length ? cards.join('') : empty('目前沒有案件', '交易雙方提出的爭議會出現在這裡。')}</div></section>`;
}

// ───────────── 對話框內容 ─────────────

export const listingForm = (deposit: bigint) => form('listing', `<input type="hidden" name="deposit" value="${deposit}" />
  <label>書名<input name="title" maxlength="80" placeholder="例如：資料結構與演算法" data-required /></label>
  <div class="form-row"><label>ISBN<input name="isbn" maxlength="20" placeholder="10 或 13 碼" data-required /></label><label>作者／課程名稱<input name="author" maxlength="80" placeholder="選填" /></label></div>
  <div class="form-row"><label>分類<select name="category">${options(categories)}</select></label><label>書況<select name="condition">${options(conditions)}</select></label></div>
  <label>書況描述<input name="note" maxlength="120" placeholder="選填，說明筆記或磨損" /></label>
  <label>照片的 IPFS 網址<input name="image" maxlength="200" placeholder="選填，ipfs://…" /></label>
  <p class="field-hint" data-size>書籍資料會寫入合約，上限 ${maxUriBytes} bytes。</p>
  <details class="form-details"><summary>已經有 IPFS 上的書籍 JSON</summary><label>metadataURI<input name="uri" maxlength="200" placeholder="ipfs://…（填了就不使用上面的書籍資料）" /></label></details>
  <label>售價（測試 ETH）<input name="price" inputmode="decimal" required placeholder="0.001" /></label>
  <div class="form-footer"><small>上架保證金 ${eth(deposit)}</small>${submit('確認上架')}</div>`);

// ISBN 雜湊存在鏈上，可以檢查書籍資料裡的 ISBN 有沒有被換過
function isbnRow(listing: Listing, info: BookInfo): [string, string][] {
  if (!info.isbn) return [];
  const matches = [info.isbn, cleanIsbn(info.isbn)].some(value => isbnHash(value) === listing.isbnHash);
  return [['ISBN', `${escape(info.isbn)}<br /><small>${matches ? '與鏈上雜湊相符' : '⚠ 與鏈上雜湊不符'}</small>`]];
}

export function bookDetail(view: View, listing: Listing) {
  const book = view.infoOf(listing);
  const info = book.state === 'ready' ? book.info : undefined;
  const sold = view.snapshot.listings.filter(item => item.seller === listing.seller && item.status === 'completed').length;
  const button = listing.status !== 'listed' ? '' : isSeller(view, listing) ? action('delist', '下架書籍', listing.id) : action('buy-prompt', '購買書籍', listing.id, 'primary');
  const rows: [string, string][] = [['賣方', `${addressLink(listing.seller)} · 成交 ${sold} 筆`], ...(info ? [['分類', escape(info.category)] as [string, string], ...isbnRow(listing, info)] : []), ['售價', currency(listing.price)], ['買方保證金', eth(listing.buyerDeposit)]];
  return `<div class="book-dialog-detail">${cover(view, listing)}<div class="detail-copy">${info?.condition ? pill(info.condition, 'green') : ''}${info?.author ? `<p>${escape(info.author)}</p>` : ''}<p>${escape(info ? info.note || '賣方沒有填寫書況描述。' : book.state === 'failed' ? book.message : '正在讀取書籍資料…')}</p>${summary(rows)}</div></div><div class="form-footer">${button}</div>`;
}

export function orderDetail(view: View, listing: Listing) {
  const notice = listing.status === 'disputed' ? '<p class="notice">交易已凍結，等待仲裁者裁決。</p>'
    : isExpired(view, listing) ? `<p class="notice">已超過面交期限，${isBuyer(view, listing) ? '你可以申請退款並取得雙方保證金。' : '買方可以申請退款。'}</p>` : '';
  return `<div class="order-meta">${stage(view, listing)}<span>#${listing.id}</span></div>${summary([['買方', addressLink(listing.buyer)], ['賣方', addressLink(listing.seller)], ['書款', eth(listing.price)], ['買方保證金', eth(listing.buyerDeposit)], ['賣方保證金', eth(listing.sellerDeposit)], ['面交期限', date(listing.deadline)]])}${notice}<div class="form-footer">${orderActions(view, listing)}</div>`;
}

export function caseDetail(view: View, listing: Listing) {
  const party = isBuyer(view, listing) || isSeller(view, listing);
  const ruling = listing.status !== 'disputed' ? `<p class="notice">裁決已完成：${listing.status === 'refunded' ? '退款給買方' : '放款給賣方'}。</p>`
    : party ? '<p class="notice">你是這筆交易的當事人，請由其他仲裁者裁決。</p>'
      : `<div class="form-footer">${action('ruling-buyer', '裁定退款給買方', listing.id)}${action('ruling-seller', '裁定放款給賣方', listing.id, 'primary')}</div>`;
  return `<div class="order-meta">${stage(view, listing)}<span>#${listing.id}</span></div>${summary([['買方', addressLink(listing.buyer)], ['賣方', addressLink(listing.seller)], ['託管總額', eth(listing.price + listing.buyerDeposit + listing.sellerDeposit)]])}
    <div class="evidence"><h3>爭議證據</h3><p>鏈上只存證據的 SHA-256。請當事人提供原始檔案或文字，在這裡比對是否一致。</p><small><code data-evidence-hash>${listing.evidenceHash}</code></small>
    <div class="dialog-form"><label>比對檔案<input type="file" data-evidence-file /></label><label>或比對文字<textarea rows="3" maxlength="400" data-evidence-text></textarea></label></div><p class="field-hint" data-evidence-result role="status"></p></div>${ruling}`;
}

export const walletDetail = (view: { account: string; rightChain: boolean }, installed: boolean) => {
  if (!installed) return `<p class="dialog-description">這個瀏覽器沒有偵測到 MetaMask。電腦請安裝瀏覽器擴充功能；手機請用 MetaMask App 內建的瀏覽器開啟這個網站。</p><div class="form-footer"><a class="button button-secondary" href="https://metamask.app.link/dapp/${escape(location.host + location.pathname)}">在 MetaMask App 開啟</a><a class="button button-primary" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">安裝 MetaMask</a></div>`;
  return `${summary([['錢包地址', addressLink(view.account)], ['網路', view.rightChain ? chainName : `<span class="status status-amber">不是 ${chainName}</span>`]])}<div class="form-footer">${action('disconnect', '中斷連線', '', 'quiet')}${action('switch-account', '切換帳號')}${view.rightChain ? '' : action('switch-chain', `切換到 ${chainName}`, '', 'primary')}</div>`;
};
