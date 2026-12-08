import {
  bearerFromHeaders,
  hashIp,
  isTokenActive,
  isWellFormedToken,
  readSessionValue,
  SESSION_COOKIE_DEV,
  SESSION_COOKIE_PROD,
  verifyToken,
} from "@/lib/auth";
import { env, isProduction, LIMITS } from "@/lib/config";
import { currentStore, secondsUntil, type Failure } from "@/lib/pipeline";
import type { TokenRecord, TokenScope } from "@/lib/store/types";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Client address for limits. On Vercel, x-real-ip / x-vercel-forwarded-for are set by the platform
 * and cannot be supplied by the client; x-forwarded-for is the fallback for local runs.
 * IPv6 addresses are reduced to their /64 prefix, which one user controls as a whole.
 */
export function clientIp(req: Request): string {
  const platform = req.headers.get("x-real-ip") ?? req.headers.get("x-vercel-forwarded-for")?.split(",")[0];
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0];
  const ip = (platform ?? forwarded ?? "").trim() || "unknown";
  if (!ip.includes(":")) return ip;
  if (ip.includes(".")) return ip.slice(ip.lastIndexOf(":") + 1); // IPv4-mapped, e.g. ::ffff:198.51.100.9
  return ipv6Prefix64(ip.split("%")[0]);
}

/** First four groups of an IPv6 address in one canonical form, so every address of a /64 maps to the same key. */
function ipv6Prefix64(ip: string): string {
  const [head, tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export function ipHashOf(req: Request): string {
  return hashIp(clientIp(req), env().IP_HASH_SALT);
}

export function failureHeaders(failure: Failure): Record<string, string> {
  const headers: Record<string, string> = { ...NO_STORE };
  if (failure.retryAfterSeconds) headers["Retry-After"] = String(failure.retryAfterSeconds);
  if (failure.status === 401) headers["WWW-Authenticate"] = 'Bearer realm="kacper-agent"';
  return headers;
}

/** REST error envelope. */
export function errorResponse(failure: Failure): Response {
  return Response.json({ error: { code: failure.code, message: failure.message } }, { status: failure.status, headers: failureHeaders(failure) });
}

export type BodyResult = { ok: true; value: unknown } | { ok: false; failure: Failure };

/** Reads a JSON body with a hard byte cap, independent of the Content-Length header. */
export async function readJsonBody(req: Request, maxBytes: number = LIMITS.bodyMaxBytes): Promise<BodyResult> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return { ok: false, failure: { status: 415, code: "unsupported_media_type", message: "Content-Type must be application/json." } };
  }
  const tooLarge: Failure = { status: 413, code: "payload_too_large", message: `Request body must be at most ${maxBytes} bytes.` };
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return { ok: false, failure: tooLarge };
  if (!req.body) return { ok: false, failure: { status: 400, code: "invalid_json", message: "Request body is empty." } };

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return { ok: false, failure: tooLarge };
    }
    chunks.push(value);
  }
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, failure: { status: 400, code: "invalid_json", message: "Request body is not valid JSON." } };
  }
}

export type AuthResult = { ok: true; token: TokenRecord } | { ok: false; failure: Failure };

const UNAUTHORIZED: Failure = { status: 401, code: "unauthorized", message: "Missing or invalid access token." };

/**
 * Bearer-token authentication for REST, MCP and A2A.
 * An address with too many failed attempts gets 429 before its token is even checked.
 */
export async function authenticateBearer(req: Request, scope: TokenScope): Promise<AuthResult> {
  // A missing or malformed token can never succeed: reject it without touching the database.
  const raw = bearerFromHeaders(req.headers);
  if (!raw || !isWellFormedToken(raw)) return { ok: false, failure: UNAUTHORIZED };

  const store = currentStore();
  const failKey = `authfail:${ipHashOf(req)}`;
  const lockout = await store.hitRateLimit(failKey, LIMITS.authFailureWindowSeconds, LIMITS.authFailuresPerWindow, 0);
  if (!lockout.allowed) {
    return {
      ok: false,
      failure: {
        status: 429,
        code: "too_many_failed_attempts",
        message: "Too many failed authentication attempts. Try again later.",
        retryAfterSeconds: secondsUntil(lockout.resetAt),
      },
    };
  }
  const token = await verifyToken(store, raw, scope);
  if (!token) {
    await store.hitRateLimit(failKey, LIMITS.authFailureWindowSeconds, LIMITS.authFailuresPerWindow, 1);
    return { ok: false, failure: UNAUTHORIZED };
  }
  return { ok: true, token };
}

export function sessionCookieName(): string {
  return isProduction() ? SESSION_COOKIE_PROD : SESSION_COOKIE_DEV;
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return undefined;
}

/** Session-cookie authentication for the web chat. The token is re-checked on every request. */
export async function authenticateSession(req: Request): Promise<AuthResult> {
  const tokenId = readSessionValue(readCookie(req, sessionCookieName()), env().SESSION_SECRET);
  if (!tokenId) return { ok: false, failure: UNAUTHORIZED };
  const token = await currentStore().findTokenById(tokenId);
  if (!token || !isTokenActive(token, "chat")) return { ok: false, failure: UNAUTHORIZED };
  return { ok: true, token };
}

/** Cookie-authenticated requests must come from our own origin (on top of SameSite=Strict). */
export function rejectCrossSite(req: Request): Response | null {
  return isSameOrigin(req) ? null : errorResponse({ status: 403, code: "forbidden", message: "Cross-site request rejected." });
}

function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === new URL(req.url).host || new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}
