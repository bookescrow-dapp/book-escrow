export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "僅支援 POST 請求" });
  }

  // Re-enable this route when the server can verify the transaction and evidence on-chain.
  return res.status(503).json({ error: "爭議證據服務尚未接上合約" });
}
