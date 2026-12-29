import {
  acceptTicket, addBook, available, buyBook, canArbitrate, cancelListing, categories, conditions, createTicket,
  date, decide, dispute, eth, profiles, refund, rolesFor, seed, statusNames, storageKey, withdraw,
  type Book, type Category, type Condition, type DemoState, type Evidence, type Order, type Profile,
} from './state';

const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector<T>(selector);
const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const dialog = $<HTMLDialogElement>('.app-dialog')!;
const body = $('.dialog-body', dialog)!;
const toast = $('.toast')!;
const screen = document.body.dataset.page;
const search = $<HTMLInputElement>('#search');
const sort = $<HTMLSelectElement>('#sort');
let category = '全部書籍';
let favoritesOnly = false;
let orderFilter = 'all';
let memory = seed();
let toastTimer = 0;
let qrTimer = 0;
let transactionTimer = 0;
let nextTransactionDeadline = Infinity;
let refreshQr: (() => void) | undefined;
let qrObjectUrl: string | undefined;
let cameraStop: (() => void) | undefined;

function read(): DemoState {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const stored = JSON.parse(raw) as DemoState;
      if (stored.active in profiles && Array.isArray(stored.books) && Array.isArray(stored.orders) && stored.settings) return stored;
    }
  } catch { /* A blocked or corrupted storage entry falls back to the in-memory demo. */ }
  return memory;
}

function save(state: DemoState) {
  memory = state;
  try { localStorage.setItem(storageKey, JSON.stringify(state)); }
  catch { notify('瀏覽器無法保存這次變更，重新整理可能會還原資料。'); }
}

// Establish one initial dataset so expired orders and transaction timestamps stay stable on reload.
memory = read();
save(memory);

function update<T>(apply: (state: DemoState) => T): T {
  const state = read();
  const result = apply(state);
  save(state);
  render();
  return result;
}

function notify(message: string) {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = window.setTimeout(() => { toast.hidden = true; }, 4800);
}

function currentBook(state: DemoState, id: string) {
  const book = state.books.find(item => item.id === id);
  if (!book) throw new Error('找不到這筆上架資料。');
  return book;
}

function currentOrder(state: DemoState, id: string) {
  const order = state.orders.find(item => item.id === id);
  if (!order) throw new Error('找不到這筆交易。');
  return order;
}

const action = (name: string, label: string, id = '', kind = 'secondary') => `<button type="button" class="button button-${kind}" data-action="${name}" data-id="${escape(id)}">${label}</button>`;
const pill = (label: string, kind = 'neutral') => `<span class="status status-${kind}">${escape(label)}</span>`;
const currency = (price: number) => `<strong class="price">${eth(price)}</strong>`;
const empty = (title: string, description: string, item = '') => `<div class="empty-state"><h3>${title}</h3><p>${description}</p>${item}</div>`;
const imageData = (value?: string) => value && /^data:image\/(png|jpeg|webp);base64,[a-zA-Z\d+/=]+$/.test(value) ? value : '';

function cover(book: Book, compact = false) {
  const photo = imageData(book.image);
  if (photo) return `<div class="cover-wrap cover-photo${compact ? ' cover-compact' : ''}"><img src="${photo}" alt="${escape(book.title)}書況照片" /></div>`;
  return `<div class="cover-wrap color-${book.color}${compact ? ' cover-compact' : ''}" aria-hidden="true"><div class="cover"><span class="cover-category">${escape(book.category)}</span><strong>${escape(book.coverTitle)}</strong><span class="cover-art"></span><span class="cover-footer">BOOKESCROW</span></div></div>`;
}

function renderMarket(state: DemoState) {
  $('[data-categories]')!.innerHTML = ['全部書籍', ...categories].map(item => `<button type="button" class="chip" data-action="category" data-id="${item}" aria-pressed="${item === category}">${item}</button>`).join('');
  $('[data-action="favorites"]')!.setAttribute('aria-pressed', String(favoritesOnly));
  const query = search!.value.trim().toLowerCase();
  const favoriteIds = new Set(state.favorites[state.active] ?? []);
  const items = state.books.filter(book => available(state, book)
    && (category === '全部書籍' || book.category === category)
    && (!favoritesOnly || favoriteIds.has(book.id))
    && (!query || [book.title, book.author, book.isbn ?? '', book.coverTitle].some(field => field.toLowerCase().includes(query))));
  items.sort((a, b) => sort!.value === 'low' ? a.price - b.price : sort!.value === 'high' ? b.price - a.price : b.createdAt - a.createdAt);
  $('[data-result-count]')!.textContent = `${items.length} 本書籍`;
  $('[data-books]')!.innerHTML = items.length ? items.map(book => {
    const favorite = favoriteIds.has(book.id);
    return `<article class="book-card">
      <button type="button" class="book-image-button" data-action="book" data-id="${book.id}" aria-label="查看${escape(book.title)}">${cover(book)}</button>
      <button type="button" class="favorite-button" data-action="favorite" data-id="${book.id}" aria-label="收藏${escape(book.title)}" aria-pressed="${favorite}">${favorite ? '♥' : '♡'}</button>
      <div class="book-details"><div class="book-meta">${pill(book.condition, book.condition === '近全新' ? 'green' : book.condition === '良好' ? 'neutral' : 'amber')}<span>${book.category}</span></div>
      <h3><button type="button" class="book-title" data-action="book" data-id="${book.id}">${escape(book.title)}</button></h3>
      <p>${escape(book.author || profiles[book.seller].name)}</p>
      <div class="card-bottom">${currency(book.price)}<button type="button" class="round-link" data-action="book" data-id="${book.id}" aria-label="查看${escape(book.title)}">↗</button></div></div>
    </article>`;
  }).join('') : empty('找不到符合條件的書', '試著更換搜尋關鍵字或分類。', action('reset-filters', '顯示全部書籍'));
}

function stage(order: Order, now = Date.now()) {
  if (order.stage === 'paid' && now >= order.dueAt) return pill('已逾期', 'amber');
  return pill(statusNames[order.stage], ({ paid: 'green', disputed: 'amber', completed: 'green', refunded: 'neutral' })[order.stage]);
}

function orderActions(state: DemoState, order: Order, now = Date.now()): string {
  if (order.stage !== 'paid') return '';
  const { isBuyer, isSeller } = rolesFor(state, order);
  if (now >= order.dueAt) return isBuyer ? action('refund', '申請退款', order.id, 'primary') : '';
  return isBuyer || isSeller ? [
    isBuyer ? action('show-qr', '顯示面交碼', order.id, 'primary') : action('scan-qr', '掃碼確認面交', order.id, 'primary'),
    action('dispute', '提出爭議', order.id, 'quiet'),
  ].join('') : '';
}

function renderTransactions(state: DemoState, now: number) {
  const credit = state.credits[state.active] ?? 0;
  const orders = state.orders.filter(order => {
    const { isBuyer, isSeller } = rolesFor(state, order);
    return orderFilter === 'buyer' ? isBuyer : orderFilter === 'seller' ? isSeller : isBuyer || isSeller;
  });
  const listings = state.books.filter(book => book.seller === state.active && available(state, book));
  const mine = state.orders.filter(order => { const { isBuyer, isSeller } = rolesFor(state, order); return isBuyer || isSeller; });
  $('[data-account-summary]')!.innerHTML = `<div class="summary-grid">
    <div class="summary-card summary-accent"><span>待提領款項</span><strong>${eth(credit)}</strong>${credit ? action('withdraw', '提領測試 ETH', '', 'light') : '<small>完成交易後，款項會顯示在這裡。</small>'}</div>
    <div class="summary-card"><span>進行中交易</span><strong>${mine.filter(order => order.stage === 'paid' || order.stage === 'disputed').length}</strong><small>待面交及爭議中的交易</small></div>
    <div class="summary-card"><span>上架中的書</span><strong>${listings.length}</strong><small>尚未售出的教科書</small></div>
  </div>`;
  $('[data-order-tabs]')!.innerHTML = [['all', '全部交易'], ['buyer', '我購買的'], ['seller', '我出售的'], ['listings', '我上架的']].map(([id, label]) => `<button type="button" class="chip" data-action="order-filter" data-id="${id}" aria-pressed="${orderFilter === id}">${label}</button>`).join('');
  const entries = orderFilter === 'listings' ? listings.map(book => `<article class="order-card"><div class="order-info">${cover(book, true)}<div><div class="order-meta">${pill('已上架', 'green')}<span>${book.category}</span></div><h3>${escape(book.title)}</h3><p>賣方保證金 ${eth(book.bond)}</p></div></div><div class="order-right">${currency(book.price)}<div class="action-row">${action('book', '查看書籍', book.id)}${action('delist', '下架', book.id, 'quiet')}</div></div></article>`) : orders.map(order => {
    const { book, isBuyer } = rolesFor(state, order);
    return `<article class="order-card"><div class="order-info">${cover(book, true)}<div><div class="order-meta">${stage(order, now)}<span>${isBuyer ? '買方' : '賣方'} · ${order.id}</span></div><h3>${escape(book.title)}</h3><p>${order.stage === 'paid' ? `面交期限 ${date(order.dueAt)}` : `交易建立 ${date(order.paidAt)}`}</p></div></div><div class="order-right">${currency(book.price)}<div class="action-row">${action('order', '交易詳情', order.id)}${orderActions(state, order, now)}</div></div></article>`;
  });
  $('[data-orders]')!.innerHTML = entries.length ? entries.join('') : empty('這裡還沒有資料', '上架或購買教科書後，就能在這裡管理。', `<a href="${import.meta.env.BASE_URL}" class="button button-secondary">前往市集</a>`);
}

function renderArbitration(state: DemoState) {
  if (!canArbitrate(state)) {
    $('[data-arbitration]')!.innerHTML = empty('請切換為仲裁員', '仲裁員才能查看爭議資料及處理裁決。', action('wallet', '切換演示身分', '', 'primary'));
    return;
  }
  const orders = state.orders.filter(order => {
    const { isBuyer, isSeller } = rolesFor(state, order);
    return !isBuyer && !isSeller && (order.stage === 'disputed' || order.decision);
  });
  const pending = orders.filter(order => order.stage === 'disputed');
  $('[data-arbitration]')!.innerHTML = `<div class="summary-grid arbitration-summary"><div class="summary-card summary-accent"><span>待處理爭議</span><strong>${pending.length}</strong></div><div class="summary-card"><span>已裁決案件</span><strong>${orders.length - pending.length}</strong></div><div class="summary-card"><span>新交易面交期限</span><strong>${state.settings.days} 天</strong>${state.active === 'arbiter' ? action('settings', '交易參數與仲裁員', '', 'quiet') : ''}</div></div>
    <section class="workspace-section" aria-labelledby="cases-title"><div class="section-heading"><div><h2 id="cases-title">爭議案件</h2></div></div><div class="order-list">${orders.length ? orders.map(order => {
      const { book } = rolesFor(state, order);
      return `<article class="order-card"><div class="order-info">${cover(book, true)}<div><div class="order-meta">${stage(order)}<span>${order.id}</span></div><h3>${escape(book.title)}</h3><p>${escape(order.evidence?.reason ?? '查看交易詳情')}</p></div></div><div class="order-right">${currency(book.price)}<div class="action-row">${action('case', order.stage === 'disputed' ? '查看案件' : '裁決詳情', order.id, 'primary')}</div></div></article>`;
    }).join('') : empty('目前沒有案件', '交易雙方提出的爭議會出現在這裡。')}</div></section>`;
}

function refreshExpiredTransactions() {
  if (Date.now() < nextTransactionDeadline) return false;
  const focused = document.activeElement;
  const state = read();
  const order = state.orders.find(item => item.id === body.dataset.deadlineOrder);
  if (dialog.open && order?.stage === 'paid' && order.dueAt <= Date.now()) {
    const { isBuyer, isSeller } = rolesFor(state, order);
    if (isBuyer || isSeller) showOrder(state, order);
  }
  render();
  if (focused instanceof HTMLElement && !focused.isConnected && !dialog.open) {
    const { action, id } = focused.dataset;
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('main button[data-action]'));
    const replacement = buttons.find(button => button.dataset.id === id && button.dataset.action === action)
      ?? buttons.find(button => button.dataset.id === id && button.dataset.action === 'order');
    replacement?.focus();
  }
  return true;
}

function render() {
  const state = read();
  $('[data-profile]')!.textContent = profiles[state.active].name;
  if (screen === 'market') renderMarket(state);
  if (screen === 'transactions') {
    const now = Date.now();
    nextTransactionDeadline = Infinity;
    for (const order of state.orders) {
      if (order.stage !== 'paid' || order.dueAt <= now) continue;
      const { isBuyer, isSeller } = rolesFor(state, order);
      if (isBuyer || isSeller) nextTransactionDeadline = Math.min(nextTransactionDeadline, order.dueAt);
    }
    renderTransactions(state, now);
    window.clearTimeout(transactionTimer);
    if (Number.isFinite(nextTransactionDeadline)) {
      const delay = Math.min(nextTransactionDeadline - Date.now(), 2_147_483_647);
      transactionTimer = window.setTimeout(() => {
        if (Date.now() >= nextTransactionDeadline) refreshExpiredTransactions();
        else render();
      }, delay);
    }
  }
  if (screen === 'arbitration') renderArbitration(state);
}

function stopDialogWork() {
  window.clearInterval(qrTimer);
  refreshQr = undefined;
  delete body.dataset.deadlineOrder;
  if (qrObjectUrl) URL.revokeObjectURL(qrObjectUrl);
  qrObjectUrl = undefined;
  cameraStop?.();
  cameraStop = undefined;
}

function open(title: string, markup: string, wide = false) {
  stopDialogWork();
  dialog.classList.toggle('dialog-wide', wide);
  body.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">${title}</h2><button type="button" class="icon-button" aria-label="關閉" data-action="close">×</button></div>${markup}<p class="form-error" role="alert" hidden></p>`;
  if (!dialog.open) dialog.showModal();
  else $('.icon-button', body)?.focus();
}

function error(error: unknown) {
  const message = error instanceof Error ? error.message : '操作失敗，請再試一次。';
  const field = dialog.open ? $('.form-error', body) : null;
  if (field) {
    field.textContent = message;
    field.hidden = false;
  } else notify(message);
}

function close() {
  stopDialogWork();
  if (dialog.open) dialog.close();
}

const options = (values: readonly string[]) => values.map(value => `<option value="${value}">${value}</option>`).join('');
const submit = (label: string) => `<button class="button button-primary" type="submit">${label}</button>`;
const wrapper = (name: string, content: string, id = '') => `<form class="dialog-form" data-form="${name}" data-id="${escape(id)}">${content}</form>`;
const summary = (rows: [string, string][]) => `<dl class="details-list">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

function showWallet(state: DemoState) {
  open('切換演示身分', `<p class="dialog-description">使用不同角色試跑上架、付款、面交與裁決。變更會保存在這個瀏覽器。</p><div class="profile-list">${Object.entries(profiles).map(([id, profile]) => `<button class="profile-option" type="button" data-action="profile" data-id="${id}" aria-pressed="${id === state.active}"><span class="profile-avatar" aria-hidden="true">${profile.name[0]}</span><span><strong>${profile.name}</strong><small>${profile.address}</small></span><span class="profile-role">${profile.role}${state.additionalArbiters?.includes(id as Profile) ? '／仲裁員' : ''}</span></button>`).join('')}</div>`);
}

function showListing(state: DemoState) {
  if (state.active === 'arbiter') { showWallet(state); return; }
  open('上架書籍', wrapper('listing', `<label>書名<input name="title" maxlength="80" required placeholder="例如：資料結構與演算法" /></label><div class="form-row"><label>作者／課程名稱<input name="author" maxlength="80" placeholder="選填" /></label><label>ISBN<input name="isbn" maxlength="20" placeholder="選填" /></label></div><div class="form-row"><label>分類<select name="category">${options(categories)}</select></label><label>書況<select name="condition">${options(conditions)}</select></label></div><label>售價（測試 ETH）<input name="price" type="number" min="0.0001" max="1" step="0.000001" required placeholder="0.007" /></label><label>書況描述<textarea name="note" maxlength="400" rows="3" placeholder="說明筆記、磨損或附錄狀況"></textarea></label><label>書況照片（選填，512 KB 以內）<input type="file" accept="image/jpeg,image/png,image/webp" name="photo" /></label><div class="form-footer"><small>上架保證金 ${eth(state.settings.bond)}</small>${submit('確認上架')}</div>`));
}

function showBook(state: DemoState, book: Book) {
  const own = state.active === book.seller;
  const completed = state.orders.filter(order => order.stage === 'completed' && rolesFor(state, order).book.seller === book.seller).length;
  open(escape(book.title), `<div class="book-dialog-detail">${cover(book)}<div class="detail-copy">${pill(book.condition, 'green')}<p>${escape(book.author || book.category)}</p><p>${escape(book.note || '賣方尚未加入書況描述。')}</p>${summary([['賣方', `${profiles[book.seller].name} · 成交 ${completed} 筆`], ['分類', book.category], ...(book.isbn ? [['ISBN', escape(book.isbn)] as [string, string]] : []), ['售價', currency(book.price)]])}</div></div><div class="form-footer">${own ? action('delist', '下架書籍', book.id) : state.active === 'arbiter' ? action('wallet', '切換演示身分') : action('buy-prompt', '購買書籍', book.id, 'primary')}</div>`, true);
}

function showOrder(state: DemoState, order: Order) {
  const { book, isBuyer, isSeller } = rolesFor(state, order);
  if (!isBuyer && !isSeller) throw new Error('目前身分無法查看這筆交易。');
  open(escape(book.title), `<div class="order-meta">${stage(order)}<span>${order.id}</span></div>${summary([['買方', profiles[order.buyer].name], ['賣方', profiles[book.seller].name], ['書款', eth(book.price)], ['買方保證金', eth(order.buyerBond)], ['賣方保證金', eth(book.bond)], ['面交期限', date(order.dueAt)]])}${order.evidence ? `<p class="notice">爭議原因：${escape(order.evidence.reason)}</p>` : ''}<div class="form-footer">${orderActions(state, order)}</div>`);
  body.dataset.deadlineOrder = order.id;
}

function confirm(title: string, description: string, form: string, id: string, label: string) {
  open(title, wrapper(form, `${description}<div class="form-footer">${action('close', '取消', '', 'quiet')}${submit(label)}</div>`, id));
}

function showCase(state: DemoState, order: Order) {
  const { book, isBuyer, isSeller } = rolesFor(state, order);
  if (!canArbitrate(state) || isBuyer || isSeller) throw new Error('請切換為非交易當事人的仲裁員再查看案件。');
  const evidence = order.evidence;
  const image = imageData(evidence?.image);
  open(escape(book.title), `<div class="order-meta">${stage(order)}<span>${order.id}</span></div>${summary([['買方', profiles[order.buyer].name], ['賣方', profiles[book.seller].name], ['託管總額', eth(book.price + order.buyerBond + book.bond)]])}<div class="evidence"><h3>爭議證據</h3>${evidence ? `<p>${escape(profiles[evidence.author].name)}：${escape(evidence.reason)}</p>${image ? `<img src="${image}" alt="交易當事人附上的書況照片" />` : ''}${evidence.checksum ? `<small>SHA-256 <code>${escape(evidence.checksum)}</code></small>` : ''}` : '<p>沒有附上證據。</p>'}</div>${order.stage === 'disputed' ? `<div class="form-footer">${action('ruling-buyer', '裁定退款給買方', order.id)}${action('ruling-seller', '裁定放款給賣方', order.id, 'primary')}</div>` : '<p class="notice">裁決已完成，當事人可從我的交易提領款項。</p>'}`, true);
}

async function showQr(id: string) {
  const ticket = update(state => createTicket(state, currentOrder(state, id)));
  open('買方面交碼', `<p class="dialog-description">確認收到書後，讓賣家掃描這個演示 QR Code。面交碼限時使用。</p><div class="qr-panel"><img width="208" height="208" alt="交易面交 QR Code" data-qr hidden /><span data-qr-timer class="status status-green" role="timer"></span></div><label class="code-label">面交碼<input type="text" data-ticket-code readonly value="${escape(ticket.code)}" /></label><div class="form-footer">${action('copy-qr', '複製面交碼', id)}<a class="button button-quiet" data-qr-download download="bookescrow-qr.png" hidden>儲存 QR 圖片</a>${action('show-qr', '重新產生', id, 'primary')}</div>`);
  const hint = $('[data-qr-timer]', body)!;
  const img = $<HTMLImageElement>('[data-qr]', body)!;
  const download = $<HTMLAnchorElement>('[data-qr-download]', body)!;
  const input = $<HTMLInputElement>('[data-ticket-code]', body)!;
  const copy = $<HTMLButtonElement>('[data-action="copy-qr"]', body)!;
  const regenerate = $<HTMLButtonElement>('[data-action="show-qr"]', body)!;
  body.dataset.deadlineOrder = id;
  const tick = () => {
    const state = read();
    const order = currentOrder(state, id);
    const now = Date.now();
    if (order.stage === 'paid' && now >= order.dueAt && state.active === order.buyer) {
      showOrder(state, order);
      return;
    }
    const valid = order.stage === 'paid' && state.active === order.buyer
      && state.tickets.some(current => current.code === ticket.code);
    const seconds = valid ? Math.max(0, Math.ceil((ticket.expiresAt - now) / 1000)) : 0;
    hint.textContent = seconds ? `剩餘 ${seconds} 秒` : '面交碼已過期';
    if (!seconds) {
      window.clearInterval(qrTimer);
      const moveFocus = document.activeElement === copy || document.activeElement === input
        || document.activeElement === download;
      input.value = '';
      input.closest('label')!.hidden = true;
      copy.disabled = true;
      img.hidden = true;
      download.hidden = true;
      if (moveFocus) regenerate.focus();
    }
  };
  refreshQr = tick;
  qrTimer = window.setInterval(tick, 1000);
  tick();
  const { toCanvas } = await import('qrcode');
  const canvas = await toCanvas(ticket.code, { width: 416, margin: 2, errorCorrectionLevel: 'M' });
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve));
  if (img.isConnected && !copy.disabled && Date.now() < ticket.expiresAt) {
    if (!blob) throw new Error('無法繪製 QR 圖片，可以直接複製面交碼。');
    qrObjectUrl = URL.createObjectURL(blob);
    img.src = qrObjectUrl;
    img.hidden = false;
    download.href = qrObjectUrl;
    download.hidden = false;
  }
}

function decoded(value: string) {
  const input = $<HTMLInputElement>('[name="code"]', body);
  if (input) input.value = value;
  const status = $('[data-camera-status]', body);
  if (status) status.textContent = '已讀到面交碼，請確認放款。';
}

async function scanFile(file: File, input: HTMLInputElement) {
  const { default: jsQR } = await import('jsqr');
  const bitmap = await createImageBitmap(file);
  try {
    if (!dialog.open || !input.isConnected) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const result = jsQR(data.data, data.width, data.height);
    if (!result) throw new Error('這張圖片沒有可讀取的 QR Code，請換一張或貼上面交碼。');
    decoded(result.data);
  } finally { bitmap.close(); }
}

async function startCamera() {
  const video = $<HTMLVideoElement>('[data-camera]', body);
  const status = $('[data-camera-status]', body);
  if (!video || !status || cameraStop) return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('相機需要 HTTPS 或本機網址，也可改用 QR 圖片或貼上面交碼。');
  status.textContent = '正在開啟相機…';
  const { default: jsQR } = await import('jsqr');
  if (!video.isConnected) return;
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } }); }
  catch { if (status.isConnected) status.textContent = '相機未啟用。你可以改用 QR 圖片或貼上面交碼。'; return; }
  const stopTracks = () => stream.getTracks().forEach(track => track.stop());
  if (!video.isConnected) { stopTracks(); return; }
  video.hidden = false;
  video.srcObject = stream;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  let frame = 0;
  let lastScan = 0;
  const stopCamera = () => { window.cancelAnimationFrame(frame); stopTracks(); video.srcObject = null; video.hidden = true; };
  cameraStop = stopCamera;
  try { await video.play(); }
  catch {
    if (cameraStop !== stopCamera) return;
    stopCamera();
    cameraStop = undefined;
    throw new Error('相機無法播放，請改用 QR 圖片或貼上面交碼。');
  }
  if (cameraStop !== stopCamera) return;
  status.textContent = '將買方的 QR Code 對準相機。';
  const scan = (time: number) => {
    if (video.videoWidth && time - lastScan > 120) {
      lastScan = time;
      canvas.width = Math.min(640, video.videoWidth);
      canvas.height = Math.max(1, Math.round(video.videoHeight * canvas.width / video.videoWidth));
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = jsQR(data.data, data.width, data.height);
      if (result) { cameraStop?.(); cameraStop = undefined; decoded(result.data); return; }
    }
    frame = window.requestAnimationFrame(scan);
  };
  frame = window.requestAnimationFrame(scan);
}

function showScanner(id: string) {
  open('掃碼確認面交', wrapper('accept', `<p class="dialog-description">掃描買方的面交碼、選擇 QR 圖片，或貼上完整面交碼。</p><video class="scanner-video" data-camera autoplay playsinline muted hidden></video><div class="action-row">${action('camera', '開啟相機')}<label class="button button-secondary file-button">選擇 QR 圖片<input type="file" accept="image/*" data-qr-file /></label></div><p class="field-hint" data-camera-status aria-live="polite"></p><label>面交碼<input name="code" required maxlength="160" autocomplete="off" placeholder="BOOKESCROW:…" /></label><div class="form-footer">${submit('確認面交與放款')}</div>`, id));
  body.dataset.deadlineOrder = id;
}

const formsWithOrder = ['accept', 'refund', 'dispute', 'ruling-buyer', 'ruling-seller'];

async function onAction(target: HTMLElement) {
  const { action: name, id = '' } = target.dataset;
  const state = read();
  switch (name) {
    case 'wallet': showWallet(state); return;
    case 'close': close(); return;
    case 'new': showListing(state); return;
    case 'profile':
      if (!(id in profiles)) return;
      update(current => { current.active = id as Profile; });
      close(); notify(`切換為 ${profiles[id as Profile].name}`); return;
    case 'category': category = id; render(); $<HTMLButtonElement>(`[data-action="category"][aria-pressed="true"]`)?.focus(); return;
    case 'favorites': favoritesOnly = !favoritesOnly; render(); return;
    case 'favorite':
      update(current => { const entry = new Set(current.favorites[current.active] ?? []); if (entry.has(id)) entry.delete(id); else entry.add(id); current.favorites[current.active] = [...entry]; });
      document.querySelectorAll<HTMLButtonElement>('[data-action="favorite"]').forEach(button => { if (button.dataset.id === id) button.focus(); }); return;
    case 'reset-filters': category = '全部書籍'; favoritesOnly = false; search!.value = ''; sort!.value = 'recent'; render(); search!.focus(); return;
    case 'order-filter': orderFilter = id; render(); $<HTMLButtonElement>('[data-order-tabs] [aria-pressed="true"]')?.focus(); return;
    case 'book': showBook(state, currentBook(state, id)); return;
    case 'order': showOrder(state, currentOrder(state, id)); return;
    case 'case': showCase(state, currentOrder(state, id)); return;
    case 'show-qr': await showQr(id); return;
    case 'scan-qr': showScanner(id); return;
    case 'camera': await startCamera(); return;
    case 'copy-qr': {
      const input = $<HTMLInputElement>('[data-ticket-code]', body)!;
      refreshQr?.();
      if (!input.isConnected || !input.value) return;
      input.select();
      try { await navigator.clipboard.writeText(input.value); notify('已複製面交碼。'); }
      catch { const status = $('.form-error', body)!; status.hidden = false; status.textContent = '面交碼已選取，可以手動複製。'; }
      return;
    }
    case 'buy-prompt': {
      const book = currentBook(state, id);
      confirm('確認託管付款', `<p class="dialog-description">購買《${escape(book.title)}》，書款與保證金會進入演示託管。</p>${summary([['書款', eth(book.price)], ['買方保證金', eth(state.settings.bond)], ['合計', currency(book.price + state.settings.bond)]])}`, 'buy', id, '以測試 ETH 付款'); return;
    }
    case 'delist': confirm('下架書籍', '<p class="dialog-description">書籍會從市集移除，賣方保證金可從我的交易提領。</p>', 'delist', id, '確認下架'); return;
    case 'refund': confirm('申請逾期退款', '<p class="dialog-description">退款包含書款與雙方保證金，完成後可從我的交易提領。</p>', 'refund', id, '確認申請退款'); return;
    case 'withdraw': confirm('提領測試 ETH', `<p class="dialog-description">將 ${eth(state.credits[state.active] ?? 0)} 提領至目前的演示錢包。</p>`, 'withdraw', '', '確認提領'); return;
    case 'dispute': open('提出書況爭議', wrapper('dispute', `<p class="dialog-description">送出後款項暫停放款，由仲裁員審查。</p><label>爭議原因<textarea name="reason" rows="4" required maxlength="400" placeholder="例如：內頁有缺漏，與上架說明不符"></textarea></label><label>書況照片（選填，512 KB 以內）<input type="file" accept="image/jpeg,image/png,image/webp" name="evidence" /></label><div class="form-footer">${submit('送出爭議')}</div>`, id)); return;
    case 'ruling-buyer': confirm('裁定退款給買方', '<p class="dialog-description">確認後，書款與雙方保證金將計入買方可提領款項。</p>', name, id, '確認裁決'); return;
    case 'ruling-seller': confirm('裁定放款給賣方', '<p class="dialog-description">確認後，書款與雙方保證金將計入賣方可提領款項。</p>', name, id, '確認裁決'); return;
    case 'settings':
      if (state.active !== 'arbiter') return;
      open('交易參數與仲裁員', wrapper('settings', `<p class="dialog-description">期限和保證金會套用於之後的交易。仲裁員可處理自己未參與的案件。</p><label>面交期限（天）<input name="days" type="number" min="1" max="30" value="${state.settings.days}" required /></label><label>保證金（測試 ETH）<input name="bond" type="number" min="0" max="1" step="0.000001" value="${state.settings.bond / 1_000_000}" required /></label><label>同時進行中的交易上限<input name="maxOrders" type="number" min="1" max="20" value="${state.settings.maxOrders}" required /></label><fieldset class="role-fieldset"><legend>指派仲裁員</legend>${Object.entries(profiles).filter(([id]) => id !== 'arbiter').map(([id, profile]) => `<label><input type="checkbox" name="arbiters" value="${id}" ${state.additionalArbiters?.includes(id as Profile) ? 'checked' : ''} />${profile.name}</label>`).join('')}</fieldset><div class="form-footer">${submit('儲存變更')}</div>`)); return;
  }
}

const formValue = (data: FormData, name: string) => String(data.get(name) ?? '').trim();
const units = (value: string) => Math.round(Number(value) * 1_000_000);

async function imageFrom(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || file.size === 0) return undefined;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 512 * 1024) throw new Error('請附上 512 KB 以內的 JPG、PNG 或 WebP。');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('無法讀取照片，請再選擇一次。'));
    reader.readAsDataURL(file);
  });
}

async function evidenceFrom(data: FormData): Promise<Omit<Evidence, 'author'>> {
  const reason = formValue(data, 'reason');
  const file = data.get('evidence');
  const image = await imageFrom(file);
  if (!(file instanceof File) || !image) return { reason };
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const checksum = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  return { reason, image, checksum };
}

async function onSubmit(form: HTMLFormElement) {
  const { form: name, id = '' } = form.dataset;
  const data = new FormData(form);
  const v = (field: string) => formValue(data, field);
  const actor = read().active;
  const evidence = name === 'dispute' ? await evidenceFrom(data) : undefined;
  const photo = name === 'listing' ? await imageFrom(data.get('photo')) : undefined;
  const message = update(state => {
    if (state.active !== actor) throw new Error('演示身分已變更，請重新確認操作。');
    const order = formsWithOrder.includes(name ?? '') ? currentOrder(state, id) : undefined;
    switch (name) {
      case 'listing': addBook(state, { title: v('title'), author: v('author'), isbn: v('isbn'), category: v('category') as Category, condition: v('condition') as Condition, price: units(v('price')), note: v('note'), image: photo }); return '書籍已上架。';
      case 'buy': buyBook(state, currentBook(state, id)); return '託管付款完成，可在我的交易確認進度。';
      case 'delist': cancelListing(state, currentBook(state, id)); return '書籍已下架，保證金可提領。';
      case 'accept': acceptTicket(state, order!, v('code')); return '已確認面交，款項已可提領。';
      case 'refund': refund(state, order!); return '退款完成，款項已可提領。';
      case 'dispute': dispute(state, order!, evidence!); return '已送出，等待仲裁員處理。';
      case 'ruling-buyer': decide(state, order!, 'buyer'); return '已裁決退款給買方。';
      case 'ruling-seller': decide(state, order!, 'seller'); return '已裁決放款給賣方。';
      case 'withdraw': return `已提領 ${eth(withdraw(state))}。`;
      case 'settings': {
        if (state.active !== 'arbiter') throw new Error('只有管理員可以調整交易參數。');
        const days = Number(v('days'));
        const bond = units(v('bond'));
        const maxOrders = Number(v('maxOrders'));
        if (![days, bond, maxOrders].every(Number.isSafeInteger) || days < 1 || days > 30 || bond < 0 || bond > 1_000_000 || maxOrders < 1 || maxOrders > 20) throw new Error('請確認期限、保證金與上限。');
        const assigned = new Set(data.getAll('arbiters').map(String));
        state.additionalArbiters = (Object.keys(profiles) as Profile[]).filter(profile => profile !== 'arbiter' && assigned.has(profile));
        state.settings = { days, bond, maxOrders }; return '交易參數與仲裁員已儲存。';
      }
      default: throw new Error('目前無法送出。');
    }
  });
  close();
  notify(message);
}

dialog.addEventListener('close', stopDialogWork);
document.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-action]') : null;
  if (target) void onAction(target).catch(error);
});
document.addEventListener('submit', event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.dataset.form) return;
  event.preventDefault();
  const button = $<HTMLButtonElement>('[type="submit"]', form);
  if (button?.disabled) return;
  if (button) button.disabled = true;
  void onSubmit(form).catch(error).finally(() => { if (button) button.disabled = false; });
});
document.addEventListener('change', event => {
  const input = event.target;
  if (input instanceof HTMLInputElement && input.hasAttribute('data-qr-file') && input.files?.[0]) {
    void scanFile(input.files[0], input).catch(cause => {
      if (dialog.open && input.isConnected) error(cause);
    });
    input.value = '';
  }
});
window.addEventListener('storage', event => {
  if (event.key !== storageKey) return;
  if (!refreshExpiredTransactions()) render();
  refreshQr?.();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  refreshExpiredTransactions();
  refreshQr?.();
});
search?.addEventListener('input', render);
sort?.addEventListener('change', render);
render();
