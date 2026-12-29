import { id as keccakText } from 'ethers';

export const categories = ['資訊工程', '商業管理', '數理統計', '設計人文', '語言學習', '其他'] as const;
export const conditions = ['近全新', '良好', '有少量筆記', '有明顯使用痕跡'] as const;
export const maxUriBytes = 256; // 合約的 MAX_URI_LENGTH

export interface BookInfo {
  title: string;
  author: string;
  isbn: string;
  category: string;
  condition: string;
  note: string;
  image: string; // ipfs://… 或空字串
}

const inlinePrefix = 'data:application/json,';
const gateways = ['https://gateway.pinata.cloud/ipfs/', 'https://ipfs.io/ipfs/', 'https://dweb.link/ipfs/'];
const maxJsonBytes = 20_000;

// 鏈上與 IPFS 的內容任何人都能寫，所以只接受格式正確的 CID，不直接使用外部網址
export function ipfsPath(uri: string): string {
  const path = uri.startsWith('ipfs://') ? uri.slice(7) : '';
  return /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{58,100})(\/[\w.-]+)*$/.test(path) && !path.includes('..') ? path : '';
}

export function imageUrl(uri: string, attempt = 0): string {
  const path = ipfsPath(uri);
  const gateway = gateways[attempt];
  return path && gateway ? gateway + path : '';
}

export const cleanIsbn = (value: string) => value.replace(/[\s-]/g, '').toUpperCase();
export const isIsbn = (value: string) => /^(\d{9}[\dX]|\d{13})$/.test(value);
export const isbnHash = (isbn: string) => keccakText(isbn);

export function parseInfo(value: unknown): BookInfo {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('書籍資料格式不正確。');
  const source = value as Record<string, unknown>;
  const text = (key: string, limit: number) => {
    const item = source[key];
    return typeof item === 'string' || typeof item === 'number' ? String(item).trim().slice(0, limit) : '';
  };
  const title = text('title', 80) || text('name', 80);
  if (!title) throw new Error('書籍資料缺少書名。');
  const category = text('category', 20);
  const image = text('image', 200);
  return {
    title,
    author: text('author', 80),
    isbn: text('isbn', 20),
    category: (categories as readonly string[]).includes(category) ? category : '其他',
    condition: text('condition', 120),
    note: text('note', 400) || text('description', 400),
    image: ipfsPath(image) ? image : '',
  };
}

// 沒有 IPFS 上傳服務時，直接把精簡的 JSON 寫進 metadataURI（data URI），書籍資料仍完整保存在鏈上
export function encodeInline(info: Partial<BookInfo>): string {
  const filled = Object.fromEntries(Object.entries(info).filter(([, value]) => value));
  return inlinePrefix + JSON.stringify(filled).replace(/%/g, '%25').replace(/#/g, '%23');
}

export const byteLength = (value: string) => new TextEncoder().encode(value).length;

// 內容由陌生人上傳，邊下載邊計算大小，超過上限就中止
export async function readLimited(response: Response, limit = maxJsonBytes): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('書籍資料過大。');
    }
    text += decoder.decode(value, { stream: true });
  }
}

async function fetchJson(path: string): Promise<string> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 20_000);
  try {
    // 公開 gateway 常限流，同時問幾個，用最先成功的
    return await Promise.any(gateways.map(async gateway => {
      const response = await fetch(gateway + path, { signal: stop.signal });
      if (!response.ok) throw new Error(String(response.status));
      return readLimited(response);
    }));
  } catch {
    throw new Error('暫時無法從 IPFS 讀取書籍資料。');
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

export async function loadInfo(uri: string): Promise<BookInfo> {
  let text: string;
  if (uri.startsWith(inlinePrefix)) text = decodeURIComponent(uri.slice(inlinePrefix.length));
  else {
    const path = ipfsPath(uri);
    if (!path) throw new Error('賣方提供的書籍資料無法讀取。');
    text = await fetchJson(path);
  }
  try { return parseInfo(JSON.parse(text)); }
  catch (cause) { throw cause instanceof SyntaxError ? new Error('書籍資料不是有效的 JSON。') : cause; }
}
