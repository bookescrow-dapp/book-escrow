import { getPinataClient, verifyAuthSession } from "../_lib/pinata.js";

const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "僅支援 POST 請求" });
  }

  const session = verifyAuthSession(req);
  if (!session) {
    return res.status(401).json({ error: "請先完成錢包身分驗證" });
  }

  const { listingId, filename, mimeType, fileSize, participants } = req.body || {};
  const numericId = Number(listingId);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    return res.status(400).json({ error: "無效的交易編號 listingId" });
  }
  if (mimeType && !ALLOWED_MIME_TYPES.includes(mimeType)) {
    return res.status(400).json({ error: "僅允許 JPEG、PNG 或 WebP 圖片" });
  }
  if (typeof fileSize === "number" && (fileSize <= 0 || fileSize > MAX_FILE_SIZE_BYTES)) {
    return res.status(400).json({ error: "證據圖片大小須介於 1 byte 至 5 MB 之間" });
  }

  // 部署時改由後端 RPC 直接讀取合約 listings(numericId) 取得 seller / buyer，不採信前端傳入名單
  const seller = String(participants?.seller || "").toLowerCase();
  const buyer = String(participants?.buyer || "").toLowerCase();
  const isParty = session.address === seller || session.address === buyer;
  if (!isParty) {
    return res.status(403).json({ error: "僅該筆交易當事人可上傳爭議證據" });
  }

  try {
    const pinata = getPinataClient();
    const url = await pinata.upload.private.createSignedURL({
      expires: 60,
      maxFileSize: MAX_FILE_SIZE_BYTES,
      mimeTypes: ALLOWED_MIME_TYPES,
      name: typeof filename === "string" && filename.trim()
        ? filename.trim().slice(0, 120)
        : `dispute-${numericId}`,
      keyvalues: {
        kind: "dispute-evidence",
        listingId: String(numericId),
        seller,
        buyer,
        uploader: session.address,
      },
    });

    return res.status(200).json({ url });
  } catch (err) {
    console.error("簽發爭議證據上傳連結失敗:", err);
    return res.status(500).json({ error: "無法簽發私有上傳連結" });
  }
}
