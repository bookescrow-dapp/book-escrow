// 從環境變數讀取金鑰，避免上傳 GitHub 時外洩
const PINATA_JWT = import.meta.env.PUBLIC_PINATA_JWT;
const IPFS_GATEWAY = "https://gateway.pinata.cloud/ipfs/";

/**
 * 1. 上傳圖片至 IPFS（用於上架書況照片、發起爭議的證據照片）
 * @param {File} file - 前端 <input type="file"> 取得的檔案
 * @returns {Promise<{uri: string, sha256: string}>}
 */
export async function uploadImageToIPFS(file) {
  if (!file) throw new Error("請先選擇圖片檔案");

  // 計算檔案 SHA-256 雜湊（發起爭議 raiseDispute 時需傳給合約驗證用）
  const arrayBuffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", arrayBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const sha256 = "0x" + hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");

  const formData = new FormData();
  formData.append("file", file);

  const res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
    method: "POST",
    headers: { Authorization: `Bearer ${PINATA_JWT}` },
    body: formData,
  });

  if (!res.ok) throw new Error("圖片上傳 IPFS 失敗");
  const data = await res.json();

  return {
    uri: `ipfs://${data.IpfsHash}`,
    sha256,
  };
}

/**
 * 2. 打包書籍文字資訊並上傳 JSON 至 IPFS
 */
export async function uploadBookMetadata({ title, isbn, condition, contact, imageUri }) {
  const metadata = {
    title,
    isbn,
    condition,
    contact,
    image: imageUri,
    createdAt: Math.floor(Date.now() / 1000),
  };

  const res = await fetch("https://api.pinata.cloud/pinning/pinJSONToIPFS", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${PINATA_JWT}`,
    },
    body: JSON.stringify({
      pinataContent: metadata,
      pinataMetadata: { name: `BookEscrow-${title}` },
    }),
  });

  if (!res.ok) throw new Error("Metadata 上傳 IPFS 失敗");
  const data = await res.json();
  return `ipfs://${data.IpfsHash}`; // 這個字串直接傳給合約 listBook()
}

/**
 * 3. 讀取 IPFS 上的 JSON 資料，並把圖片網址轉成網頁可顯示的 HTTPS
 */
export async function fetchBookMetadata(ipfsUri) {
  if (!ipfsUri) return null;
  const httpUrl = ipfsUri.replace("ipfs://", IPFS_GATEWAY);
  const res = await fetch(httpUrl);
  if (!res.ok) throw new Error("讀取 IPFS Metadata 失敗");
  const data = await res.json();

  if (data.image && data.image.startsWith("ipfs://")) {
    data.imageUrl = data.image.replace("ipfs://", IPFS_GATEWAY);
  }
  return data;
}
