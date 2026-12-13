export const categories = ['資訊工程', '商業管理', '數理統計', '設計人文', '語言學習', '其他'] as const;
export const conditions = ['近全新', '良好', '有少量筆記', '有明顯使用痕跡'] as const;
export const profiles = {
  buyer: { name: '林同學', address: '0x128F…a72C', role: '買家' },
  seller: { name: '陳同學', address: '0x672A…28D1', role: '賣家' },
  bookseller: { name: '李同學', address: '0x3Aa8…29B7', role: '賣家' },
  arbiter: { name: '仲裁員', address: '0xA8E0…301F', role: '管理員' },
} as const;

export type Profile = keyof typeof profiles;
export type Condition = typeof conditions[number];
export type Category = typeof categories[number];
type Stage = 'paid' | 'disputed' | 'completed' | 'refunded';

export const statusNames: Record<Stage, string> = {
  paid: '待面交', disputed: '爭議處理中', completed: '已完成', refunded: '已退款',
};

export interface Book {
  id: string;
  title: string;
  coverTitle: string;
  author: string;
  isbn?: string;
  category: Category;
  condition: Condition;
  price: number;
  bond: number;
  note: string;
  image?: string;
  seller: Profile;
  color: number;
  createdAt: number;
  cancelled?: boolean;
}

export interface Evidence {
  reason: string;
  author: Profile;
  filename?: string;
  image?: string;
  checksum?: string;
}

export interface Order {
  id: string;
  bookId: string;
  buyer: Profile;
  stage: Stage;
  paidAt: number;
  dueAt: number;
  buyerBond: number;
  evidence?: Evidence;
  decision?: 'buyer' | 'seller';
}

interface Ticket { orderId: string; buyer: Profile; code: string; expiresAt: number }
export interface DemoState {
  active: Profile;
  books: Book[];
  orders: Order[];
  favorites: Partial<Record<Profile, string[]>>;
  credits: Partial<Record<Profile, number>>;
  withdrawals: Partial<Record<Profile, number>>;
  tickets: Ticket[];
  additionalArbiters?: Profile[];
  settings: { bond: number; days: number; maxOrders: number };
}

export const day = 86_400_000;
export const ticketTtl = 60_000;
export const storageKey = 'book-escrow-demo-v1';
export const eth = (amount: number) => `${Number((amount / 1_000_000).toFixed(6))} ETH`;
export const date = (value: number) => new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(value);

type Seed = Pick<Book, 'title' | 'coverTitle' | 'author' | 'category' | 'condition' | 'price' | 'note'>;
const inventory: Seed[] = [
  { title: '資料結構與演算法', coverTitle: 'DATA STRUCTURES', author: '資訊工程系常用教材', category: '資訊工程', condition: '良好', price: 7000, note: '書頁完整，前兩章有鉛筆註記。適合修習資料結構與演算法入門。' },
  { title: '個體經濟學原理', coverTitle: 'MICRO ECONOMICS', author: '經濟學基礎課程', category: '商業管理', condition: '近全新', price: 9000, note: '書角保存良好，內頁乾淨，附書末練習題。' },
  { title: '機率與統計入門', coverTitle: 'PROBABILITY', author: '統計學基礎課程', category: '數理統計', condition: '有少量筆記', price: 6000, note: '有少量常用公式筆記，封面略有折痕，頁數完整。' },
  { title: '設計的基本法則', coverTitle: 'DESIGN PRINCIPLES', author: '設計概論指定閱讀', category: '設計人文', condition: '良好', price: 8000, note: '彩色內頁無缺漏，封面有一般使用痕跡。' },
  { title: '資料庫系統概論', coverTitle: 'DATABASE SYSTEMS', author: '資管系核心教材', category: '資訊工程', condition: '近全新', price: 10000, note: '含關聯式模型和 SQL 章節，內頁無寫畫。' },
  { title: '商用英文寫作', coverTitle: 'BUSINESS ENGLISH', author: '實用英文系列', category: '語言學習', condition: '有少量筆記', price: 5000, note: '第一單元有筆記和例句標記，其餘頁面保存良好。' },
  { title: '線性代數與應用', coverTitle: 'LINEAR ALGEBRA', author: '大學數學課程', category: '數理統計', condition: '良好', price: 6500, note: '封面有少許磨損，含各章練習與解題提示。' },
  { title: '管理學入門', coverTitle: 'MANAGEMENT', author: '管理學概論課程', category: '商業管理', condition: '良好', price: 5500, note: '保存整齊，章節摘要適合考前複習。' },
];

export function seed(now = Date.now()): DemoState {
  const books = inventory.map((book, i): Book => ({
    ...book, id: `sample-${i + 1}`, seller: i % 2 ? 'bookseller' : 'seller', bond: 1000, color: i % 6, createdAt: now - i * 3600000,
  }));
  const makeOrder = (i: number, stage: Stage, age: number): Order => {
    const book = { ...books[i], id: `history-${i + 1}`, createdAt: now - age * day };
    books.push(book);
    return { id: `BE-100${i + 1}`, bookId: book.id, stage, buyer: 'buyer', buyerBond: 1000, paidAt: now - age * day, dueAt: now + (7 - age) * day };
  };
  const expired = makeOrder(4, 'paid', 8);
  const disputed = makeOrder(3, 'disputed', 2);
  disputed.evidence = { author: 'buyer', reason: '面交時發現教科書有缺頁，與上架說明不符。已請賣方確認並申請退款。' };
  return {
    active: 'buyer', books, orders: [disputed, expired, makeOrder(6, 'completed', 12)], favorites: {}, credits: { buyer: 1000 },
    withdrawals: {}, tickets: [], settings: { bond: 1000, days: 7, maxOrders: 3 },
  };
}

export function available(state: DemoState, book: Book) {
  return !book.cancelled && !state.orders.some(order => order.bookId === book.id);
}

export function rolesFor(state: DemoState, order: Order) {
  const book = state.books.find(item => item.id === order.bookId);
  if (!book) throw new Error('這筆交易的書籍不存在。');
  return { book, isBuyer: order.buyer === state.active, isSeller: book.seller === state.active };
}

export function canArbitrate(state: DemoState) {
  return state.active === 'arbiter' || (state.additionalArbiters ?? []).includes(state.active);
}

export function addBook(state: DemoState, input: Pick<Book, 'title' | 'author' | 'isbn' | 'category' | 'condition' | 'price' | 'note' | 'image'>, now = Date.now()) {
  if (state.active === 'arbiter') throw new Error('請切換為買家或賣家再上架。');
  if (!input.title || !categories.includes(input.category) || !conditions.includes(input.condition) || !Number.isSafeInteger(input.price) || input.price < 100 || input.price > 1_000_000) {
    throw new Error('請確認書籍資料與售價，售價範圍為 0.0001 至 1 測試 ETH。');
  }
  const book: Book = { ...input, id: crypto.randomUUID(), seller: state.active, coverTitle: input.title, color: (state.books.length + 1) % 6, createdAt: now, bond: state.settings.bond };
  state.books.unshift(book);
  return book;
}

export function buyBook(state: DemoState, book: Book, now = Date.now()) {
  if (state.active === book.seller || state.active === 'arbiter' || !available(state, book)) throw new Error('這本書目前無法購買。');
  const activeCount = [state.active, book.seller].map(profile => state.orders.filter(order => {
    if (order.stage !== 'paid' && order.stage !== 'disputed') return false;
    return order.buyer === profile || state.books.some(item => item.id === order.bookId && item.seller === profile);
  }).length);
  if (Math.max(...activeCount) >= state.settings.maxOrders) throw new Error('買方或賣方的進行中交易已達上限。');
  const order: Order = { id: `BE-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, buyer: state.active, bookId: book.id, stage: 'paid', paidAt: now, dueAt: now + state.settings.days * day, buyerBond: state.settings.bond };
  state.orders.unshift(order);
  return order;
}

export function cancelListing(state: DemoState, book: Book) {
  if (book.seller !== state.active || !available(state, book)) throw new Error('只有賣家可以下架未售出書籍。');
  book.cancelled = true;
  credit(state, book.seller, book.bond);
}

export function createTicket(state: DemoState, order: Order, now = Date.now()) {
  if (state.active !== order.buyer || order.stage !== 'paid' || now >= order.dueAt) throw new Error('目前無法產生面交碼。');
  state.tickets = state.tickets.filter(ticket => ticket.expiresAt > now && ticket.orderId !== order.id);
  const ticket = { orderId: order.id, buyer: order.buyer, code: `BOOKESCROW:${order.id}:${crypto.randomUUID()}`, expiresAt: Math.min(now + ticketTtl, order.dueAt) };
  state.tickets.push(ticket);
  return ticket;
}

function credit(state: DemoState, profile: Profile, amount: number) {
  state.credits[profile] = (state.credits[profile] ?? 0) + amount;
}

function finalize(state: DemoState, order: Order, book: Book, result: 'delivered' | 'buyer' | 'seller') {
  order.stage = result === 'buyer' ? 'refunded' : 'completed';
  state.tickets = state.tickets.filter(ticket => ticket.orderId !== order.id);
  if (result === 'delivered') {
    credit(state, book.seller, book.price + book.bond);
    credit(state, order.buyer, order.buyerBond);
  } else {
    credit(state, result === 'buyer' ? order.buyer : book.seller, book.price + book.bond + order.buyerBond);
  }
}

export function acceptTicket(state: DemoState, order: Order, value: string, now = Date.now()) {
  const { book, isSeller } = rolesFor(state, order);
  if (!isSeller || order.stage !== 'paid' || now >= order.dueAt) throw new Error('目前無法確認面交。');
  const valid = state.tickets.some(ticket => ticket.orderId === order.id && ticket.buyer === order.buyer && ticket.code === value.trim() && now < ticket.expiresAt);
  if (!valid) throw new Error('面交碼無效或已過期，請買方重新產生。');
  finalize(state, order, book, 'delivered');
}

export function refund(state: DemoState, order: Order, now = Date.now()) {
  const { book, isBuyer } = rolesFor(state, order);
  if (!isBuyer || order.stage !== 'paid' || now < order.dueAt) throw new Error('只有已逾期的待面交交易可申請退款。');
  finalize(state, order, book, 'buyer');
}

export function dispute(state: DemoState, order: Order, evidence: Omit<Evidence, 'author'>, now = Date.now()) {
  const { isBuyer, isSeller } = rolesFor(state, order);
  if ((!isBuyer && !isSeller) || order.stage !== 'paid' || now >= order.dueAt || !evidence.reason.trim()) throw new Error('目前無法對這筆交易提出爭議。');
  order.stage = 'disputed';
  order.evidence = { ...evidence, author: state.active };
  state.tickets = state.tickets.filter(ticket => ticket.orderId !== order.id);
}

export function decide(state: DemoState, order: Order, result: 'buyer' | 'seller') {
  const { book, isBuyer, isSeller } = rolesFor(state, order);
  if (!canArbitrate(state) || isBuyer || isSeller || order.stage !== 'disputed') throw new Error('只有非交易當事人的仲裁員可以裁決爭議中的交易。');
  order.decision = result;
  finalize(state, order, book, result);
}

export function withdraw(state: DemoState) {
  const amount = state.credits[state.active] ?? 0;
  if (!amount) throw new Error('目前沒有可提領的金額。');
  state.credits[state.active] = 0;
  state.withdrawals[state.active] = (state.withdrawals[state.active] ?? 0) + amount;
  return amount;
}
