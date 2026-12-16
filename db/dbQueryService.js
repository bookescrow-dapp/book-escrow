import { ethers } from "ethers";
import { fetchBookMetadata } from "./ipfsService.js";

const STATUS_MAP = ["Listed", "Paid", "Completed", "Refunded", "Disputed", "Cancelled"];

export async function getAllBooks(contract) {
  const total = Number(await contract.nextListingId());
  const promises = [];

  for (let i = 1; i < total; i++) {
    promises.push(getSingleBook(contract, i));
  }

  const books = await Promise.all(promises);
  return books.filter((b) => b !== null);
}

export async function getSingleBook(contract, listingId) {
  try {
    const item = await contract.listings(listingId);
    const metadata = await fetchBookMetadata(item.metadataURI).catch(err => {
      console.warn(`讀取 Listing #${listingId} 的 IPFS 資料失敗:`, err);
      return null;
    });

    return {
      listingId: Number(item.listingId),
      seller: item.seller,
      buyer: item.buyer,
      priceEth: ethers.formatEther(item.price),
      sellerDepositEth: ethers.formatEther(item.sellerDeposit),
      buyerDepositEth: ethers.formatEther(item.buyerDeposit),
      deadline: Number(item.deadline),
      status: STATUS_MAP[Number(item.status)],
      title: metadata?.title || "未命名書籍",
      isbn: metadata?.isbn || "",
      condition: metadata?.condition || "",
      imageUrl: metadata?.imageUrl || "",
    };
  } catch (err) {
    console.error(`讀取 Listing #${listingId} 失敗:`, err);
    return null;
  }
}

export async function getSellerCompletedCount(contract, sellerAddress) {
  const filter = contract.filters.DeliveryCompleted(null, sellerAddress, null);
  const events = await contract.queryFilter(filter);
  return events.length;
}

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
