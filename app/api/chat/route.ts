import { authenticateSession, errorResponse, ipHashOf, NO_STORE, readJsonBody, rejectCrossSite } from "@/lib/http";
import { publicAnswer, runAsk } from "@/lib/pipeline";

export const runtime = "nodejs";
export const maxDuration = 30;

/** Web chat: same pipeline as REST, authenticated by the session cookie set at login. */
export async function POST(req: Request): Promise<Response> {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const auth = await authenticateSession(req);
  if (!auth.ok) return errorResponse(auth.failure);

  const body = await readJsonBody(req);
  if (!body.ok) return errorResponse(body.failure);

  const outcome = await runAsk({ token: auth.token, ipHash: ipHashOf(req), channel: "chat" }, body.value);
  if (!outcome.ok) return errorResponse(outcome);

  return Response.json(publicAnswer(outcome.result), { headers: NO_STORE });
}
