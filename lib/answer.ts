import type { HistoryMessage } from "@/lib/input";
import { detectInjectionSignals, trimHistory } from "@/lib/input";
import type { LlmClient } from "@/lib/llm";
import { guardOutput, templateAnswer, type GuardedAnswer } from "@/lib/output-guard";
import { costUsd } from "@/lib/pricing";
import { buildSystemPrompt, buildUserTurn } from "@/lib/prompt";

export interface AnswerDeps {
  llm: LlmClient;
  canary: string;
}

export interface AnswerResult extends GuardedAnswer {
  costUsd: number;
  /** Input heuristics + guard flags, for the log. */
  flags: string[];
}

let systemPromptCache: { canary: string; text: string } | null = null;

function systemPrompt(canary: string): string {
  if (systemPromptCache?.canary !== canary) {
    systemPromptCache = { canary, text: buildSystemPrompt(canary) };
  }
  return systemPromptCache.text;
}

/** Guesses the reply language for server-generated messages when the model gave none. */
export function guessLanguage(text: string): "pl" | "en" {
  return /[ąćęłńóśźż]|\b(jak|czy|ile|gdzie|jakie|jaki|kiedy|co|dlaczego|ma|jest)\b/i.test(text) ? "pl" : "en";
}

/**
 * The single core used by chat, REST, MCP and A2A.
 * The model gets no tools; its only output is a JSON answer that passes the output guard.
 */
export async function answer(deps: AnswerDeps, question: string, history: HistoryMessage[]): Promise<AnswerResult> {
  const recentHistory = trimHistory(history);
  const inputFlags = detectInjectionSignals([question, ...recentHistory.map((m) => m.content)].join("\n"));
  const userTurn = buildUserTurn(question, recentHistory, inputFlags.length > 0);

  const result = await deps.llm.complete({ system: systemPrompt(deps.canary), userTurn });
  const cost = costUsd(result.model, result.usage);
  const flags = inputFlags.map((f) => `input:${f}`);

  if (result.status !== "ok") {
    const language = guessLanguage(question);
    const kind = result.status === "refusal" ? "declined" : "unknown";
    const text =
      result.status === "refusal"
        ? templateAnswer("blocked", language)
        : language === "pl"
          ? "Nie udało mi się przygotować poprawnej odpowiedzi. Spróbuj zadać pytanie inaczej."
          : "I could not produce a valid answer. Please rephrase the question.";
    return {
      kind,
      answer: text,
      sources: [],
      known: false,
      language,
      guardFlags: [],
      costUsd: cost,
      flags: [...flags, `llm:${result.status === "refusal" ? "refusal" : result.reason}`],
    };
  }

  const guarded = guardOutput(result.output, deps.canary);
  return { ...guarded, costUsd: cost, flags: [...flags, ...guarded.guardFlags.map((f) => `guard:${f}`)] };
}
