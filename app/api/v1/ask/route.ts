import { authenticateBearer, errorResponse, ipHashOf, NO_STORE, readJsonBody } from "@/lib/http";
import { runAsk } from "@/lib/pipeline";

export const runtime = "nodejs";
export const maxDuration = 30;

/** REST: POST /api/v1/ask with `Authorization: Bearer <token>` and `{ "question": "...", "history": [] }`. */
export async function POST(req: Request): Promise<Response> {
  const auth = await authenticateBearer(req, "api");
  if (!auth.ok) return errorResponse(auth.failure);

  const body = await readJsonBody(req);
  if (!body.ok) return errorResponse(body.failure);

  const outcome = await runAsk({ token: auth.token, ipHash: ipHashOf(req), channel: "rest" }, body.value);
  if (!outcome.ok) return errorResponse(outcome);

  const { result } = outcome;
  return Response.json(
    {
      answer: result.answer,
      sources: result.sources,
      known: result.known,
      kind: result.kind,
      language: result.language,
      limits: { remaining_today: outcome.remainingToday },
    },
    { headers: NO_STORE },
  );
}
