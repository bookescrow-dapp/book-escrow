import { ZeroAddress, ZeroHash } from 'ethers';

export const statuses = ['listed', 'paid', 'completed', 'refunded', 'disputed', 'cancelled'] as const; // 順序同合約 enum
export type Status = typeof statuses[number];

export interface Listing {
  id: number;
  seller: string;
  buyer: string; // 還沒賣出時是空字串
  price: bigint;
  sellerDeposit: bigint;
  buyerDeposit: bigint;
  paidAt: number;
  deadline: number; // unix 秒
  status: Status;
  isbnHash: string;
  evidenceHash: string; // 沒有爭議時是空字串
  uri: string;
}
export type RawListing = Record<string, unknown> & { seller: string; buyer: string; price: bigint; sellerDeposit: bigint; buyerDeposit: bigint; isbnHash: string; evidenceHash: string; metadataURI: string };

// 合約不檢查 metadataURI 的編碼，亂碼會讓 ethers 在讀取欄位時丟錯；
// 只把那一筆當成沒有書籍資料，不能影響其他人的交易
export function readUri(raw: { metadataURI: string }): string {
  try { return raw.metadataURI; }
  catch { return ''; }
}

export function toListing(raw: RawListing, listingId: number): Listing {
  return {
    id: listingId,
    seller: raw.seller,
    buyer: raw.buyer === ZeroAddress ? '' : raw.buyer,
    price: raw.price,
    sellerDeposit: raw.sellerDeposit,
    buyerDeposit: raw.buyerDeposit,
    paidAt: Number(raw.paidAt),
    deadline: Number(raw.deliveryDeadline),
    status: statuses[Number(raw.status)]!,
    isbnHash: raw.isbnHash,
    evidenceHash: raw.evidenceHash === ZeroHash ? '' : raw.evidenceHash,
    uri: readUri(raw),
  };
}
