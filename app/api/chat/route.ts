import { authenticateSession, errorResponse, ipHashOf, isSameOrigin, NO_STORE, readJsonBody } from "@/lib/http";
import { runAsk } from "@/lib/pipeline";

export const runtime = "nodejs";
export const maxDuration = 30;

/** Web chat: same pipeline as REST, authenticated by the session cookie set at login. */
export async function POST(req: Request): Promise<Response> {
  if (!isSameOrigin(req)) return errorResponse({ status: 403, code: "forbidden", message: "Cross-site request rejected." });

  const auth = await authenticateSession(req);
  if (!auth.ok) return errorResponse(auth.failure);

  const body = await readJsonBody(req);
  if (!body.ok) return errorResponse(body.failure);

  const outcome = await runAsk({ token: auth.token, ipHash: ipHashOf(req), channel: "chat" }, body.value);
  if (!outcome.ok) return errorResponse(outcome);

  const { result } = outcome;
  return Response.json(
    { answer: result.answer, sources: result.sources, known: result.known, kind: result.kind, language: result.language },
    { headers: NO_STORE },
  );
}
