import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { LIMITS } from "@/lib/config";
import type { Store, TokenRecord, TokenScope } from "@/lib/store/types";

export const TOKEN_PREFIX = "kma_";
const TOKEN_FORMAT = /^kma_[A-Za-z0-9_-]{43}$/;

export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isWellFormedToken(token: string): boolean {
  return TOKEN_FORMAT.test(token);
}

export function isTokenActive(token: TokenRecord, scope: TokenScope, now: Date = new Date()): boolean {
  return token.revokedAt === null && token.expiresAt.getTime() > now.getTime() && token.scopes.includes(scope);
}

/** Looks up a raw token. Malformed tokens never reach the database. */
export async function verifyToken(store: Store, raw: string, scope: TokenScope): Promise<TokenRecord | null> {
  if (!isWellFormedToken(raw)) return null;
  const record = await store.findTokenByHash(hashToken(raw));
  return record && isTokenActive(record, scope) ? record : null;
}

/** Bearer token from the Authorization header only. Tokens in the URL are never accepted. */
export function bearerFromHeaders(headers: Headers): string | null {
  const value = headers.get("authorization");
  if (!value) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(value.trim());
  return match ? match[1] : null;
}

// --- Chat session cookie: <base64url(payload)>.<base64url(hmac)>, payload = {tid, exp}

export const SESSION_COOKIE_DEV = "kma_session";
export const SESSION_COOKIE_PROD = "__Host-kma_session";

interface SessionPayload {
  tid: string;
  exp: number;
}

function sign(data: string, secret: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function createSessionValue(tokenId: string, secret: string, now: number = Date.now()): string {
  const payload: SessionPayload = { tid: tokenId, exp: now + LIMITS.sessionTtlSeconds * 1000 };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

/** Returns the token id from a valid, unexpired session cookie. */
export function readSessionValue(value: string | undefined, secret: string, now: number = Date.now()): string | null {
  if (!value) return null;
  const [body, signature] = value.split(".");
  if (!body || !signature) return null;
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<SessionPayload>;
    if (typeof payload.tid !== "string" || typeof payload.exp !== "number" || payload.exp <= now) return null;
    return payload.tid;
  } catch {
    return null;
  }
}

export function hashIp(ip: string, salt: string): string {
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}
