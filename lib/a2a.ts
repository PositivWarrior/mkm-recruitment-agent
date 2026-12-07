import { randomUUID } from "node:crypto";
import { z } from "zod";
import { APP_TITLE, LIMITS } from "@/lib/config";
import type { AskOutcome } from "@/lib/pipeline";

/**
 * Minimal A2A server: Agent Card + the SendMessage operation over JSON-RPC.
 * Supports A2A 1.0 ("SendMessage", result {message}) and 0.3 ("message/send", result = Message with kind).
 * The agent is stateless: each message should be a self-contained question.
 */

export type A2aVersion = "1.0" | "0.3";

const PartSchema = z
  .object({
    kind: z.string().optional(),
    text: z.string().optional(),
  })
  .passthrough();

const MessageSchema = z
  .object({
    messageId: z.string().max(200).optional(),
    contextId: z.string().max(200).optional(),
    role: z.string().optional(),
    parts: z.array(PartSchema).min(1).max(20),
  })
  .passthrough();

export const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string().max(200), z.number(), z.null()]).optional(),
  method: z.string().max(100),
  params: z.unknown().optional(),
});

export const SEND_METHODS: Record<string, A2aVersion> = { SendMessage: "1.0", "message/send": "0.3" };

export const RPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  unsupportedOperation: -32004,
  versionNotSupported: -32009,
  /** Server-defined: authentication, rate limit or budget. */
  accessDenied: -32001,
  rateLimited: -32029,
} as const;

/** Version from the A2A-Version header; an empty header means 0.3 per the spec. */
export function requestedVersion(headers: Headers): string {
  return headers.get("a2a-version")?.trim() || "0.3";
}

export function extractQuestion(params: unknown): { ok: true; question: string; contextId?: string } | { ok: false; message: string } {
  const parsed = z.object({ message: MessageSchema }).passthrough().safeParse(params);
  if (!parsed.success) return { ok: false, message: "params.message with at least one text part is required" };
  const text = parsed.data.message.parts
    .filter((p) => typeof p.text === "string" && (p.kind === undefined || p.kind === "text"))
    .map((p) => p.text as string)
    .join("\n")
    .trim();
  if (!text) return { ok: false, message: "message must contain a text part" };
  if (text.length > LIMITS.questionMaxChars) return { ok: false, message: `text must be at most ${LIMITS.questionMaxChars} characters` };
  return { ok: true, question: text, contextId: parsed.data.message.contextId };
}

export function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0" as const, id: id ?? null, error: { code, message } };
}

export function rpcResultFromOutcome(
  id: unknown,
  outcome: Extract<AskOutcome, { ok: true }>,
  version: A2aVersion,
  contextId: string | undefined,
) {
  const r = outcome.result;
  const data = { sources: r.sources, known: r.known, kind: r.kind, language: r.language };
  const base = { messageId: randomUUID(), contextId: contextId ?? randomUUID() };
  if (version === "1.0") {
    const message = {
      ...base,
      role: "ROLE_AGENT",
      parts: [{ text: r.answer, mediaType: "text/plain" }, { data, mediaType: "application/json" }],
    };
    return { jsonrpc: "2.0" as const, id: id ?? null, result: { message } };
  }
  const message = {
    kind: "message",
    ...base,
    role: "agent",
    parts: [{ kind: "text", text: r.answer }, { kind: "data", data }],
  };
  return { jsonrpc: "2.0" as const, id: id ?? null, result: message };
}

export function agentCard(baseUrl: string) {
  const url = `${baseUrl}/api/a2a`;
  return {
    name: APP_TITLE,
    description:
      "AI agent representing Kacper Margol (full-stack developer, AI automation) in recruitment. Answers questions about " +
      "his CV, experience, projects, skills, limitations, availability and contact, only from approved CV materials. " +
      "Says so when something is not covered. Stateless: send self-contained questions.",
    version: "1.0.0",
    provider: { organization: "Kacper Margol", url: "https://kacpermargol.eu" },
    documentationUrl: `${baseUrl}/docs`,
    supportedInterfaces: [{ url, protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
    // Fields read by A2A 0.3 clients.
    protocolVersion: "0.3.0",
    url,
    preferredTransport: "JSONRPC",
    capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false },
    securitySchemes: {
      bearer: {
        httpAuthSecurityScheme: {
          scheme: "Bearer",
          description: "Access token issued by Kacper for the evaluation (Authorization: Bearer <token>).",
        },
      },
    },
    securityRequirements: [{ schemes: { bearer: { list: [] } } }],
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: [
      {
        id: "ask_about_kacper",
        name: "Questions about Kacper Margol",
        description:
          "Answers questions about Kacper's CV, commercial experience, projects, skills, limitations, availability and contact. " +
          "Returns the answer text plus a data part with sources (knowledge-section ids) and known=true/false.",
        tags: ["recruitment", "cv", "candidate", "full-stack", "ai-automation"],
        examples: [
          "Jakie doświadczenie ma Kacper z n8n i RAG?",
          "How many years of commercial experience does Kacper have?",
          "Is Kacper a senior developer?",
        ],
        inputModes: ["text/plain"],
        outputModes: ["text/plain", "application/json"],
      },
    ],
  };
}
