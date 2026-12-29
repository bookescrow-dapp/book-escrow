import { verifyTypedData, type TypedDataDomain } from 'ethers';

// 買方面交時簽的 EIP-712 訊息，型別必須與合約的 CONFIRM_TYPEHASH 完全一致
export const confirmTypes = {
  Confirm: [
    { name: 'listingId', type: 'uint256' },
    { name: 'buyer', type: 'address' },
    { name: 'deadline', type: 'uint256' },
  ],
};
export const ticketSeconds = 60;

export interface Ticket { listingId: number; deadline: number; signature: string }

export const confirmDomain = (chainId: number, verifyingContract: string): TypedDataDomain => ({ name: 'BookEscrow', version: '1', chainId, verifyingContract });

// QR 內容格式依照合約交接文件：{"listingId":"0","deadline":1700000000,"signature":"0x…"}
export const encodeTicket = (ticket: Ticket) => JSON.stringify({ ...ticket, listingId: String(ticket.listingId) });

export function decodeTicket(text: string): Ticket {
  let value: Record<string, unknown> | null = null;
  try { value = JSON.parse(text); } catch { /* 下面統一回報格式錯誤 */ }
  const listingId = Number(value?.listingId);
  const deadline = Number(value?.deadline);
  const signature = value?.signature;
  if (!value || value.listingId === '' || !Number.isSafeInteger(listingId) || listingId < 0
    || !Number.isSafeInteger(deadline) || deadline <= 0
    || typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new Error('這不是有效的面交碼，請買方重新產生。');
  }
  return { listingId, deadline, signature };
}

// 送交易前先在前端檢查，避免賣方花手續費送出一定會失敗的交易
export function checkTicket(ticket: Ticket, expected: { listingId: number; buyer: string; now: number }, domain: TypedDataDomain) {
  if (ticket.listingId !== expected.listingId) throw new Error(`這張面交碼屬於交易 #${ticket.listingId}，不是目前這筆。`);
  if (expected.now >= ticket.deadline) throw new Error('面交碼已過期，請買方重新產生。');
  let signer = '';
  try {
    signer = verifyTypedData(domain, confirmTypes, { listingId: ticket.listingId, buyer: expected.buyer, deadline: ticket.deadline }, ticket.signature);
  } catch { /* 簽章格式錯誤視同簽署者不符 */ }
  if (signer.toLowerCase() !== expected.buyer.toLowerCase()) throw new Error('面交碼不是這筆交易的買方簽的。');
}
