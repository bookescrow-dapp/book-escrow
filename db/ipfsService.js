const IPFS_GATEWAY = "https://gateway.pinata.cloud/ipfs/";
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function buildAuthHeaders(authToken) {
  const headers = { "Content-Type": "application/json" };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  return headers;
}

async function computeSha256Hex(file) {
  const arrayBuffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", arrayBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return "0x" + hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * 1. 上傳書況照片至公開 Pinata（透過後端 60 秒簽名連結）
 * 保留前端既有選檔介面：傳入 File 物件，回傳 { uri, sha256 }
 */
export async function uploadImageToIPFS(file, { authToken } = {}) {
  if (!file) throw new Error("請先選擇圖片檔案");
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    throw new Error("僅支援 JPEG、PNG 或 WebP 格式圖片");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("圖片大小不可超過 5 MB");
  }

  const sha256 = await computeSha256Hex(file);

  const signRes = await fetch("/api/uploads/book-photo", {
    method: "POST",
    headers: buildAuthHeaders(authToken),
    body: JSON.stringify({
      filename: file.name,
      mimeType: file.type,
      fileSize: file.size,
    }),
  });
  if (!signRes.ok) throw new Error("取得書況照片上傳連結失敗");
  const { url } = await signRes.json();

  const formData = new FormData();
  formData.append("file", file);

  const uploadRes = await fetch(url, {
    method: "POST",
    body: formData,
  });
  if (!uploadRes.ok) throw new Error("書況照片上傳失敗");

  const result = await uploadRes.json();
  const cid = result?.data?.cid;
  if (!cid) throw new Error("上傳回應缺少 data.cid");

  return {
    uri: `ipfs://${cid}`,
    sha256,
  };
}

/**
 * 2. 上傳爭議照片至私有 Pinata（綁定交易 listingId）
 */
export async function uploadDisputeEvidenceToIPFS(file, { listingId, authToken } = {}) {
  if (!file) throw new Error("請先選擇爭議證據圖片");
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    throw new Error("僅支援 JPEG、PNG 或 WebP 格式圖片");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("證據圖片大小不可超過 5 MB");
  }

  const sha256 = await computeSha256Hex(file);

  const signRes = await fetch("/api/uploads/dispute-evidence", {
    method: "POST",
    headers: buildAuthHeaders(authToken),
    body: JSON.stringify({
      listingId,
      filename: file.name,
      mimeType: file.type,
      fileSize: file.size,
    }),
  });
  if (!signRes.ok) throw new Error("取得爭議證據上傳連結失敗");
  const { url } = await signRes.json();

  const formData = new FormData();
  formData.append("file", file);

  const uploadRes = await fetch(url, {
    method: "POST",
    body: formData,
  });
  if (!uploadRes.ok) throw new Error("爭議證據上傳失敗");

  const result = await uploadRes.json();
  const cid = result?.data?.cid;
  if (!cid) throw new Error("上傳回應缺少 data.cid");

  return {
    uri: `ipfs://${cid}`,
    cid,
    sha256,
  };
}

/**
 * 3. 由後端驗證並上傳公開書籍 Metadata JSON（不含 contact）
 */
export async function uploadBookMetadata({ title, isbn, condition, imageUri, authToken }) {
  const res = await fetch("/api/metadata/book", {
    method: "POST",
    headers: buildAuthHeaders(authToken),
    body: JSON.stringify({
      title,
      isbn,
      condition,
      imageUri,
    }),
  });

  if (!res.ok) throw new Error("Metadata 上傳失敗");
  const { metadataURI } = await res.json();
  return metadataURI;
}

/**
 * 4. 向後端申請私有爭議證據的短效檢視連結
 */
export async function requestDisputeEvidenceAccessLink({ listingId, cid, authToken }) {
  const res = await fetch("/api/disputes/evidence-link", {
    method: "POST",
    headers: buildAuthHeaders(authToken),
    body: JSON.stringify({ listingId, cid }),
  });

  if (!res.ok) throw new Error("無權限或無法取得爭議證據檢視連結");
  return res.json();
}

/**
 * 5. 讀取公開 IPFS Metadata JSON，並轉出網頁可顯示的 imageUrl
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
