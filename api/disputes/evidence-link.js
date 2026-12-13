import { getPinataClient, isValidCid, verifyAuthSession } from "../_lib/pinata.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "僅支援 POST 請求" });
  }

  const session = verifyAuthSession(req);
  if (!session) {
    return res.status(401).json({ error: "請先完成錢包身分驗證" });
  }

  const { listingId, cid } = req.body || {};
  const numericId = Number(listingId);
  if (!Number.isInteger(numericId) || numericId <= 0 || !isValidCid(cid)) {
    return res.status(400).json({ error: "無效的 listingId 或 cid" });
  }

  try {
    const pinata = getPinataClient();
    const listed = await pinata.files.private.list().cid(cid);
    const fileRecord = listed?.files?.[0];
    if (!fileRecord || fileRecord.keyvalues?.listingId !== String(numericId)) {
      return res.status(404).json({ error: "找不到對應此交易的爭議證據檔案" });
    }

    const seller = String(fileRecord.keyvalues?.seller || "").toLowerCase();
    const buyer = String(fileRecord.keyvalues?.buyer || "").toLowerCase();
    const isParty = session.address === seller || session.address === buyer;
    const isArbitrator = session.role === "arbitrator";

    if (!isParty && !isArbitrator) {
      return res.status(403).json({ error: "無權限檢視此筆交易的爭議證據" });
    }

    const url = await pinata.gateways.private.createAccessLink({
      cid,
      expires: 60,
    });

    return res.status(200).json({ url, expiresIn: 60 });
  } catch (err) {
    console.error("簽發爭議證據檢視連結失敗:", err);
    return res.status(500).json({ error: "無法產生短效檢視連結" });
  }
}
