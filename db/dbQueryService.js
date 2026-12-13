import { ethers } from "ethers";
import { fetchBookMetadata } from "./ipfsService.js";

// 狀態代碼對照表（需與合約 enum Status 順序完全一致）
const STATUS_MAP = ["Listed", "Paid", "Completed", "Refunded", "Disputed", "Cancelled"];

/**
 * 撈取所有書籍列表（合併鏈上資料 + IPFS 書名與照片）
 */
export async function getAllBooks(contract) {
  const total = Number(await contract.nextListingId());
  const promises = [];

  for (let i = 1; i < total; i++) {
    promises.push(getSingleBook(contract, i));
  }

  const books = await Promise.all(promises);
  return books.filter((b) => b !== null);
}

/**
 * 撈取單一書籍完整資料
 */
export async function getSingleBook(contract, listingId) {
  try {
    const item = await contract.listings(listingId);
    const metadata = await fetchBookMetadata(item.metadataURI);

    return {
      listingId: Number(item.listingId),
      seller: item.seller,
      buyer: item.buyer,
      priceEth: ethers.formatEther(item.price),
      sellerDepositEth: ethers.formatEther(item.sellerDeposit),
      buyerDepositEth: ethers.formatEther(item.buyerDeposit),
      deadline: Number(item.deadline),
      status: STATUS_MAP[Number(item.status)],
      // IPFS 資料
      title: metadata?.title || "未命名書籍",
      isbn: metadata?.isbn || "",
      condition: metadata?.condition || "",
      contact: metadata?.contact || "",
      imageUrl: metadata?.imageUrl || "",
    };
  } catch (err) {
    console.error(`讀取 Listing #${listingId} 失敗:`, err);
    return null;
  }
}

/**
 * 查詢某位賣家的歷史成交總數（市集頁面顯示賣家信用用）
 */
export async function getSellerCompletedCount(contract, sellerAddress) {
  const filter = contract.filters.DeliveryCompleted(null, sellerAddress, null);
  const events = await contract.queryFilter(filter);
  return events.length;
}

/**
 * 查詢爭議事件紀錄（仲裁後台讀取 evidenceHash / evidenceURI 用）
 */
export async function getDisputeEvents(contract, listingId = null) {
  const filter = contract.filters.DisputeRaised(listingId);
  const events = await contract.queryFilter(filter);
  return events.map((ev) => ({
    listingId: Number(ev.args.listingId ?? ev.args[0]),
    raiser: ev.args.raiser ?? ev.args[1],
    evidenceHash: ev.args.evidenceHash ?? ev.args[2],
    evidenceURI: ev.args.evidenceURI ?? ev.args[3] ?? "",
  }));
}
