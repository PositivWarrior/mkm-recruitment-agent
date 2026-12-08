import Anthropic from "@anthropic-ai/sdk";
import { answer, type AnswerDeps, type AnswerResult } from "@/lib/answer";
import { env, isAgentDisabled, LIMITS, LLM } from "@/lib/config";
import { AskInputSchema } from "@/lib/input";
import { AnthropicLlmClient, type LlmClient } from "@/lib/llm";
import { logError } from "@/lib/log";
import { worstCaseCostUsd } from "@/lib/pricing";
import { buildSystemPrompt } from "@/lib/prompt";
import { getStore } from "@/lib/store";
import type { Channel, Store, TokenRecord } from "@/lib/store/types";

export interface Failure {
  status: 400 | 401 | 403 | 404 | 413 | 415 | 429 | 500 | 502 | 503;
  code: string;
  message: string;
  retryAfterSeconds?: number;
}

export type AskOutcome = { ok: true; result: AnswerResult; remainingToday: number } | ({ ok: false } & Failure);

export interface Caller {
  token: TokenRecord;
  ipHash: string;
  channel: Channel;
}

/** The answer fields every channel returns to the caller (cost, flags and guard details stay internal). */
export function publicAnswer(r: AnswerResult) {
  return { answer: r.answer, sources: r.sources, known: r.known, kind: r.kind, language: r.language };
}

export interface PipelineDeps extends AnswerDeps {
  store: Store;
}

let depsOverride: PipelineDeps | null = null;
let llmInstance: LlmClient | null = null;

function getDeps(): PipelineDeps {
  if (depsOverride) return depsOverride;
  const e = env();
  if (!llmInstance) {
    if (!e.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not configured");
    llmInstance = new AnthropicLlmClient(e.ANTHROPIC_API_KEY, e.ANTHROPIC_MODEL);
  }
  return { store: getStore(), llm: llmInstance, canary: e.PROMPT_CANARY };
}

/** Store only (no LLM needed), for authentication and health checks. */
export function currentStore(): Store {
  return depsOverride?.store ?? getStore();
}

/** For tests only. */
export function setDeps(deps: PipelineDeps | null): void {
  depsOverride = deps;
}

/** Longest possible prompt in characters: system prompt + question + full history with markup. */
const MAX_PROMPT_CHARS =
  buildSystemPrompt("x".repeat(64)).length +
  LIMITS.questionMaxChars +
  LIMITS.historyMaxMessages * (LIMITS.historyItemMaxChars + 64) +
  1_000;
/**
 * Worst case of one token per UTF-16 code unit (crafted text can tokenise that badly; normal text is 3–4 characters
 * per token). Input is NFKC-normalised before its length is checked, so the prompt cannot grow past this.
 */
const MAX_PROMPT_TOKENS = MAX_PROMPT_CHARS;

/** Amount booked against the budget before a call: the larger of the configured cap and the model's worst case. */
export function reservationUsd(model: string): number {
  return Math.max(LLM.maxCallCostUsd, worstCaseCostUsd(model, MAX_PROMPT_TOKENS, LLM.maxTokens));
}

export function secondsUntil(date: Date): number {
  return Math.max(1, Math.ceil((date.getTime() - Date.now()) / 1000));
}

function rateLimited(message: string, resetAt: Date): AskOutcome {
  return { ok: false, status: 429, code: "rate_limited", message, retryAfterSeconds: secondsUntil(resetAt) };
}

/**
 * Every channel (chat, REST, MCP, A2A) goes through this function after authentication:
 * kill switch → input validation → rate limits → concurrency slot → budget reservation → answer() → spend + log.
 */
export async function runAsk(caller: Caller, rawInput: unknown): Promise<AskOutcome> {
  if (isAgentDisabled()) {
    return { ok: false, status: 503, code: "agent_disabled", message: "The agent is temporarily disabled. Please contact Kacper." };
  }

  const parsed = AskInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    return { ok: false, status: 400, code: "invalid_input", message: `${where}${issue?.message ?? "invalid input"}` };
  }

  const deps = getDeps();
  const { store } = deps;
  const tokenKey = `tok:${caller.token.id}`;

  const perMinute = await store.hitRateLimit(`${tokenKey}:m`, 60, LIMITS.perTokenPerMinute, 1);
  if (!perMinute.allowed) return rateLimited(`Limit of ${LIMITS.perTokenPerMinute} questions per minute reached.`, perMinute.resetAt);
  const perDay = await store.hitRateLimit(`${tokenKey}:d`, 86_400, LIMITS.perTokenPerDay, 1);
  if (!perDay.allowed) return rateLimited(`Daily limit of ${LIMITS.perTokenPerDay} questions reached.`, perDay.resetAt);
  const perIp = await store.hitRateLimit(`ip:${caller.ipHash}:m`, 60, LIMITS.perIpPerMinute, 1);
  if (!perIp.allowed) return rateLimited("Too many requests from this address.", perIp.resetAt);

  const slot = await store.acquireSlot(tokenKey, LIMITS.concurrentPerToken, LIMITS.slotTtlSeconds);
  if (!slot) {
    return { ok: false, status: 429, code: "too_many_concurrent", message: "Too many parallel requests for this token.", retryAfterSeconds: 2 };
  }

  const started = Date.now();
  try {
    // The worst-case cost is booked before the call, so parallel requests cannot overshoot the budget.
    const e = env();
    const reserved = reservationUsd(e.ANTHROPIC_MODEL);
    if (!(await store.reserveSpend(reserved, e.BUDGET_DAILY_USD, e.BUDGET_TOTAL_USD))) {
      return {
        ok: false,
        status: 429,
        code: "budget_exhausted",
        message: "The test budget for this agent is used up. Please write to Kacper: kacpermargol@gmail.com.",
      };
    }
    // If the call fails, the reservation stays booked: a failed call may still have been billed.
    const result = await answer(deps, parsed.data.question, parsed.data.history);
    await store.addSpend(result.costUsd - reserved);
    await store
      .logInteraction({
        tokenLabel: caller.token.label,
        channel: caller.channel,
        question: parsed.data.question,
        answer: result.answer,
        kind: result.kind,
        sources: result.sources,
        costUsd: result.costUsd,
        flags: result.flags,
        ipHash: caller.ipHash,
        latencyMs: Date.now() - started,
      })
      .catch((error: unknown) => logError("interaction log failed", error));
    return { ok: true, result, remainingToday: Math.max(0, LIMITS.perTokenPerDay - perDay.count) };
  } catch (error: unknown) {
    logError("answer failed", error);
    if (error instanceof Anthropic.APIError) {
      return { ok: false, status: 502, code: "upstream_error", message: "The language model is unavailable right now. Please try again." };
    }
    return { ok: false, status: 500, code: "internal_error", message: "Unexpected error." };
  } finally {
    await store.releaseSlot(slot).catch((error: unknown) => logError("slot release failed", error));
  }
}
