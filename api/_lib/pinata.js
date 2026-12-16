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
 * 驗證後端簽發的 session token（HMAC-SHA256 簽章 payload: { address, exp }）
 * 不信任前端 body / header 自報的演示角色或 localStorage
 */
export function verifyAuthSession(req) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) return null;

  const authHeader = req.headers?.authorization;
  if (typeof authHeader !== "string") return null;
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
    if (typeof payload?.address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(payload.address)) return null;
    if (!Number.isSafeInteger(payload.exp)) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return { address: payload.address.toLowerCase() };
  } catch {
    return null;
  }
}
