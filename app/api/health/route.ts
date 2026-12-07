import { timingSafeEqual } from "node:crypto";
import { env, LIMITS } from "@/lib/config";
import { logError } from "@/lib/log";
import { currentStore } from "@/lib/pipeline";

export const runtime = "nodejs";

function isCron(req: Request): boolean {
  const secret = env().CRON_SECRET;
  const header = req.headers.get("authorization") ?? "";
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Public: static liveness only (no database work, so it cannot be used to burn quota).
 * Vercel Cron (with CRON_SECRET): touches the database so the free Supabase project stays awake,
 * and deletes interaction logs older than the retention period.
 */
export async function GET(req: Request): Promise<Response> {
  if (!isCron(req)) return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  try {
    const deleted = await currentStore().maintenance(LIMITS.logRetentionDays);
    return Response.json({ ok: true, purged: deleted }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    logError("maintenance failed", error);
    return Response.json({ ok: false }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
