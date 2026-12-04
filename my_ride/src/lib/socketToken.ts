import crypto from "crypto";

export interface SocketAuthPayload {
  userId: string;
  role: "user" | "partner" | "admin";
  exp: number;
}

function getSocketSecret(): string {
  const secret = process.env.SOCKET_INTERNAL_SECRET || process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error("Missing SOCKET_INTERNAL_SECRET / AUTH_SECRET");
  }
  return secret;
}

export function signSocketToken(
  userId: string,
  role: "user" | "partner" | "admin",
  ttlSeconds = 3600
): string {
  const payload: SocketAuthPayload = {
    userId,
    role,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", getSocketSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}
