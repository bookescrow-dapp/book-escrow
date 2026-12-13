import crypto from "node:crypto";
import { PinataSDK } from "pinata";

export function getPinataClient() {
  const pinataJwt = process.env.PINATA_JWT;
  const pinataGateway = process.env.PINATA_GATEWAY;
  if (!pinataJwt || !pinataGateway) {
    throw new Error("伺服器尚未設定 PINATA_JWT 或 PINATA_GATEWAY");
  }
  return new PinataSDK({ pinataJwt, pinataGateway });
}

/**
 * 驗證後端簽發的 session token（HMAC-SHA256 簽章 payload: { address, role, exp }）
 * 不信任前端 body / header 自報的演示角色或 localStorage
 */
export function verifyAuthSession(req) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return null;

  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!payload.address || typeof payload.exp !== "number") return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return {
      address: String(payload.address).toLowerCase(),
      role: String(payload.role || "user"),
    };
  } catch {
    return null;
  }
}

export function isValidCid(cid) {
  return typeof cid === "string" && /^[a-zA-Z0-9]{20,120}$/.test(cid);
}
