import { getPinataClient, verifyAuthSession } from "../_lib/pinata.js";
import { isValidCid } from "../../db/ipfsService.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "僅支援 POST 請求" });
  }

  const session = verifyAuthSession(req);
  if (!session) {
    return res.status(401).json({ error: "請先完成錢包身分驗證" });
  }

  const { title, isbn, condition, imageUri } = req.body || {};
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  const cleanIsbn = typeof isbn === "string" ? isbn.trim() : "";
  const cleanCondition = typeof condition === "string" ? condition.trim() : "";
  const cleanImage = typeof imageUri === "string" ? imageUri.trim() : "";

  if (!cleanTitle || !cleanIsbn || !cleanCondition) {
    return res.status(400).json({ error: "書名、ISBN 與書況為必填欄位" });
  }
  if (!cleanImage.startsWith("ipfs://") || !isValidCid(cleanImage.slice(7))) {
    return res.status(400).json({ error: "imageUri 必須包含有效的 IPFS CID" });
  }

  if (cleanTitle.length > 80 || cleanIsbn.length > 20 || cleanCondition.length > 120) {
    return res.status(400).json({ error: "書名、ISBN 或書況超過長度限制" });
  }

  const publicMetadata = {
    title: cleanTitle,
    isbn: cleanIsbn,
    condition: cleanCondition,
    image: cleanImage,
    createdAt: Math.floor(Date.now() / 1000),
  };

  try {
    const pinata = getPinataClient();
    const upload = await pinata.upload.public
      .json(publicMetadata)
      .name(`BookEscrow-${cleanTitle.slice(0, 60)}`)
      .keyvalues({
        kind: "book-metadata",
        seller: session.address,
      });

    return res.status(200).json({
      metadataURI: `ipfs://${upload.cid}`,
    });
  } catch (err) {
    console.error("上傳書籍 Metadata 失敗:", err);
    return res.status(500).json({ error: "Metadata 上傳失敗" });
  }
}
