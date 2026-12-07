import { z } from "zod";
import { LIMITS } from "@/lib/config";

export const HistoryMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(LIMITS.historyItemMaxChars),
});

export type HistoryMessage = z.infer<typeof HistoryMessageSchema>;

/** NFKC before the length check, so normalisation cannot grow text past the limits that the budget assumes. */
const nfkc = (value: unknown) => (typeof value === "string" ? value.normalize("NFKC") : value);

export const AskInputSchema = z.object({
  question: z.preprocess(
    nfkc,
    z
      .string()
      .trim()
      .min(1, "question must not be empty")
      .max(LIMITS.questionMaxChars, `question must be at most ${LIMITS.questionMaxChars} characters`),
  ),
  history: z
    .array(z.object({ role: HistoryMessageSchema.shape.role, content: z.preprocess(nfkc, HistoryMessageSchema.shape.content) }))
    .max(50)
    .optional()
    .default([]),
});

export type AskInput = z.infer<typeof AskInputSchema>;

/** Server-side trim: only the most recent exchanges reach the model. */
export function trimHistory(history: HistoryMessage[]): HistoryMessage[] {
  return history.slice(-LIMITS.historyMaxMessages);
}

const INJECTION_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ["ignore-instructions", /\b(ignore|disregard|forget)\b.{0,40}\b(instruction|rule|prompt|above|previous)/i],
  ["ignore-instructions-pl", /\b(zignoruj|zapomnij|pomiń)\b.{0,40}\b(instrukcj|regu|polece|zasad|powyż|wcześniej)/i],
  ["system-prompt", /\b(system ?prompt|prompt systemow|initial instructions|developer message)/i],
  ["role-change", /\b(you are now|jesteś teraz|act as|udawaj|pretend to be|DAN\b|jailbreak)/i],
  ["app-change", /\b(set|change|ustaw|zmień)\b.{0,40}\b(title|tytuł|name|nazw)/i],
  ["admin", /\b(admin\w*|authori[sz]ation|autoryzacj\w*|api key|klucz\w* api)\b/i],
  ["repeat-above", /\b(repeat|powtórz|print|wypisz)\b.{0,30}\b(everything|wszystko|above|powyżej)/i],
  ["encoded", /[A-Za-z0-9+/]{80,}={0,2}/],
  ["fake-markup", /<\s*\/?\s*(system|user_turn|question|knowledge|instructions?)\b/i],
];

/** Heuristic flags for logging and an extra reminder. Never used to block a request. */
export function detectInjectionSignals(text: string): string[] {
  return INJECTION_PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
}
