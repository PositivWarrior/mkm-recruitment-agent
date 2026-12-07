import {
  extractQuestion,
  JsonRpcRequestSchema,
  requestedVersion,
  RPC_ERRORS,
  rpcError,
  rpcResultFromOutcome,
  SEND_METHODS,
} from "@/lib/a2a";
import { authenticateBearer, failureHeaders, ipHashOf, NO_STORE, readJsonBody } from "@/lib/http";
import { runAsk, type Failure } from "@/lib/pipeline";

export const runtime = "nodejs";
export const maxDuration = 30;

function rpcFailure(id: unknown, failure: Failure): Response {
  const code =
    failure.status === 429
      ? RPC_ERRORS.rateLimited
      : failure.status === 400
        ? RPC_ERRORS.invalidParams
        : failure.status >= 500
          ? RPC_ERRORS.internal
          : RPC_ERRORS.accessDenied;
  return Response.json(rpcError(id, code, `${failure.code}: ${failure.message}`), {
    status: failure.status,
    headers: failureHeaders(failure),
  });
}

/** A2A JSON-RPC endpoint (SendMessage / message/send). Same auth, limits and budget as REST. */
export async function POST(req: Request): Promise<Response> {
  const auth = await authenticateBearer(req, "api");
  if (!auth.ok) return rpcFailure(null, auth.failure);

  const body = await readJsonBody(req);
  if (!body.ok) {
    const code = body.failure.code === "invalid_json" ? RPC_ERRORS.parse : RPC_ERRORS.invalidRequest;
    return Response.json(rpcError(null, code, body.failure.message), { status: body.failure.status, headers: NO_STORE });
  }

  const rpc = JsonRpcRequestSchema.safeParse(body.value);
  if (!rpc.success) return Response.json(rpcError(null, RPC_ERRORS.invalidRequest, "Invalid JSON-RPC request"), { headers: NO_STORE });
  const { id, method, params } = rpc.data;

  const version = SEND_METHODS[method];
  if (!version) {
    return Response.json(rpcError(id, RPC_ERRORS.methodNotFound, `Method not supported: ${method}. Use SendMessage.`), { headers: NO_STORE });
  }
  const major = requestedVersion(req.headers).split(".")[0];
  if (major !== "0" && major !== "1") {
    return Response.json(rpcError(id, RPC_ERRORS.versionNotSupported, "Supported A2A versions: 1.0, 0.3"), { headers: NO_STORE });
  }

  const extracted = extractQuestion(params);
  if (!extracted.ok) return Response.json(rpcError(id, RPC_ERRORS.invalidParams, extracted.message), { headers: NO_STORE });

  const outcome = await runAsk({ token: auth.token, ipHash: ipHashOf(req), channel: "a2a" }, { question: extracted.question, history: [] });
  if (!outcome.ok) return rpcFailure(id, outcome);

  return Response.json(rpcResultFromOutcome(id, outcome, version, extracted.contextId), {
    headers: { ...NO_STORE, "A2A-Version": version },
  });
}
