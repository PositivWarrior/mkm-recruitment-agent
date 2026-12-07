import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { LIMITS } from "@/lib/config";
import { authenticateBearer, failureHeaders, ipHashOf, readJsonBody } from "@/lib/http";
import { HistoryMessageSchema } from "@/lib/input";
import { runAsk, type Caller } from "@/lib/pipeline";

export const runtime = "nodejs";
export const maxDuration = 30;

const TOOL_DESCRIPTION =
  "Ask Kacper Margol's recruitment agent a question about his CV, experience, projects, skills, limitations, " +
  "availability or contact details. Answers come only from his approved CV materials; when something is not covered, " +
  "the answer says so (known=false). Each answer lists knowledge-section ids as sources. Polish or English.";

const AnswerOutputSchema = z.object({
  answer: z.string(),
  sources: z.array(z.string()),
  known: z.boolean(),
  kind: z.enum(["answer", "unknown", "declined"]),
  language: z.enum(["pl", "en"]),
});

/** One stateless MCP server per request, bound to the already-authenticated caller. */
function handlerFor(caller: Caller): (req: Request) => Promise<Response> {
  return createMcpHandler(
    (server) => {
      server.registerTool(
        "ask_about_kacper",
        {
          title: "Ask about Kacper Margol",
          description: TOOL_DESCRIPTION,
          inputSchema: z.object({
            question: z.string().min(1).max(LIMITS.questionMaxChars).describe("The question, in Polish or English."),
            history: z
              .array(HistoryMessageSchema)
              .max(50)
              .optional()
              .describe("Optional earlier turns of this conversation, oldest first."),
          }),
          outputSchema: AnswerOutputSchema,
          annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true, destructiveHint: false },
        },
        async ({ question, history }) => {
          const outcome = await runAsk(caller, { question, history: history ?? [] });
          if (!outcome.ok) {
            return { isError: true, content: [{ type: "text" as const, text: `${outcome.code}: ${outcome.message}` }] };
          }
          const r = outcome.result;
          const structured = { answer: r.answer, sources: r.sources, known: r.known, kind: r.kind, language: r.language };
          const sourcesLine = r.sources.length ? `\n\nSources: ${r.sources.join(", ")}` : "";
          return { content: [{ type: "text" as const, text: `${r.answer}${sourcesLine}` }], structuredContent: structured };
        },
      );
    },
    {
      serverInfo: { name: "kacper-margol-recruitment-agent", version: "1.0.0" },
      instructions: "Use ask_about_kacper for any question about Kacper Margol as a job candidate.",
    },
  );
}

async function handle(req: Request): Promise<Response> {
  const auth = await authenticateBearer(req, "api");
  if (!auth.ok) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: auth.failure.message } },
      { status: auth.failure.status, headers: failureHeaders(auth.failure) },
    );
  }
  const caller: Caller = { token: auth.token, ipHash: ipHashOf(req), channel: "mcp" };
  if (req.method !== "POST") return handlerFor(caller)(req);

  // Same byte cap as REST/A2A before the MCP SDK parses anything.
  const body = await readJsonBody(req);
  if (!body.ok) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: body.failure.message } },
      { status: body.failure.status },
    );
  }
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  const capped = new Request(req.url, { method: "POST", headers, body: JSON.stringify(body.value) });
  return handlerFor(caller)(capped);
}

export { handle as GET, handle as POST, handle as DELETE };
