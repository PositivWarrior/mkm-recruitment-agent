import { z } from "zod";
import { createSessionValue, verifyToken } from "@/lib/auth";
import { env, isProduction, LIMITS } from "@/lib/config";
import { errorResponse, ipHashOf, NO_STORE, readJsonBody, rejectCrossSite, sessionCookieName } from "@/lib/http";
import { currentStore, secondsUntil } from "@/lib/pipeline";

export const runtime = "nodejs";

const LoginSchema = z.object({ code: z.string().trim().min(1).max(200) });

function cookie(value: string, maxAgeSeconds: number): string {
  const secure = isProduction() ? "; Secure" : "";
  return `${sessionCookieName()}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
}

/** Login to the web chat with an access code (a token with the "chat" scope). */
export async function POST(req: Request): Promise<Response> {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const store = currentStore();
  const failKey = `login:${ipHashOf(req)}`;
  // Every attempt is counted atomically up front (parallel guesses cannot slip past the check);
  // a successful login gives its count back, so people behind one shared address do not lock each other out.
  const attempts = await store.hitRateLimit(failKey, LIMITS.loginWindowSeconds, LIMITS.loginAttemptsPerWindow, 1);
  if (!attempts.allowed) {
    return errorResponse({
      status: 429,
      code: "too_many_attempts",
      message: "Too many login attempts. Try again later.",
      retryAfterSeconds: secondsUntil(attempts.resetAt),
    });
  }

  const body = await readJsonBody(req, 1024);
  if (!body.ok) return errorResponse(body.failure);
  const parsed = LoginSchema.safeParse(body.value);
  if (!parsed.success) return errorResponse({ status: 400, code: "invalid_input", message: "Access code is required." });

  const token = await verifyToken(store, parsed.data.code, "chat");
  if (!token) return errorResponse({ status: 401, code: "invalid_code", message: "Invalid or expired access code." });

  await store.hitRateLimit(failKey, LIMITS.loginWindowSeconds, LIMITS.loginAttemptsPerWindow, -1);

  return Response.json(
    { ok: true },
    { headers: { ...NO_STORE, "Set-Cookie": cookie(createSessionValue(token.id, env().SESSION_SECRET), LIMITS.sessionTtlSeconds) } },
  );
}

/** Logout. */
export async function DELETE(req: Request): Promise<Response> {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;
  return Response.json({ ok: true }, { headers: { ...NO_STORE, "Set-Cookie": cookie("", 0) } });
}
