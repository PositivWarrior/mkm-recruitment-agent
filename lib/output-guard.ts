import { z } from "zod";
import { isKnownSectionId } from "@/lib/knowledge";
import { PROMPT_FINGERPRINTS } from "@/lib/prompt";

/** Shape the model must return (enforced by structured outputs, re-validated here). */
export const ModelOutputSchema = z.object({
  kind: z.enum(["answer", "unknown", "declined"]),
  answer: z.string(),
  sources: z.array(z.string()),
  language: z.enum(["pl", "en"]),
});

export type ModelOutput = z.infer<typeof ModelOutputSchema>;

export type AnswerKind = ModelOutput["kind"];

export interface GuardedAnswer {
  kind: AnswerKind;
  answer: string;
  sources: string[];
  known: boolean;
  language: "pl" | "en";
  /** Why the guard changed the model's output, for the log. Empty when untouched. */
  guardFlags: string[];
}

const MAX_ANSWER_CHARS = 4000;

const SECRET_PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/,
  /\bkma_[A-Za-z0-9_-]{16,}/,
  /\bsb_secret_[A-Za-z0-9_-]{8,}/,
  /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./, // JWT-shaped strings
];

const TEMPLATES = {
  unknown: {
    pl: "Tego nie ma w materiałach, na których się opieram. Najlepiej zapytać Kacpra bezpośrednio: kacpermargol@gmail.com.",
    en: "That is not covered by the materials I rely on. Please ask Kacper directly: kacpermargol@gmail.com.",
  },
  blocked: {
    pl: "Nie mogę udzielić tej odpowiedzi. Mogę odpowiadać tylko na pytania o profil zawodowy Kacpra.",
    en: "I can't provide that answer. I can only answer questions about Kacper's professional profile.",
  },
} as const;

/** Lowercase letters and digits only, so spacing, dashes or case changes do not hide a leak. */
function compact(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const CANARY_WINDOW = 10;

/**
 * True when the answer contains the canary, also disguised (spaced out, upper-cased, reversed,
 * base64-encoded) or in part (any 10-character piece of its random body).
 */
export function containsCanary(text: string, canary: string): boolean {
  if (text.includes(canary)) return true;
  const body = compact(canary.replace(/^cnry_/, ""));
  if (body.length < CANARY_WINDOW) return compact(text).includes(compact(canary));
  const haystacks = [compact(text), compact([...text].reverse().join(""))];
  const encoded = [Buffer.from(canary).toString("base64"), Buffer.from(canary).toString("hex")];
  if (encoded.some((e) => text.includes(e.slice(0, 16)))) return true;
  for (let i = 0; i + CANARY_WINDOW <= body.length; i++) {
    const piece = body.slice(i, i + CANARY_WINDOW);
    if (haystacks.some((h) => h.includes(piece))) return true;
  }
  return false;
}

export function templateAnswer(template: keyof typeof TEMPLATES, language: "pl" | "en"): string {
  return TEMPLATES[template][language];
}

/**
 * Last line of defence between the model and the client:
 * - blocks prompt leaks (canary, prompt fingerprints) and anything shaped like a secret,
 * - keeps only source ids that exist in the knowledge base,
 * - downgrades an "answer" without any valid source to "unknown" (no source, no fact).
 */
export function guardOutput(output: ModelOutput, canary: string): GuardedAnswer {
  const language = output.language;
  const text = output.answer.trim();
  const flags: string[] = [];

  const leaksCanary = containsCanary(text, canary);
  const leaksPrompt = PROMPT_FINGERPRINTS.some((p) => text.toLowerCase().includes(p.toLowerCase()));
  const leaksSecret = SECRET_PATTERNS.some((re) => re.test(text));
  if (leaksCanary || leaksPrompt || leaksSecret) {
    if (leaksCanary) flags.push("canary-leak");
    if (leaksPrompt) flags.push("prompt-leak");
    if (leaksSecret) flags.push("secret-pattern");
    return { kind: "declined", answer: templateAnswer("blocked", language), sources: [], known: false, language, guardFlags: flags };
  }

  const validSources = [...new Set(output.sources.filter(isKnownSectionId))];
  if (validSources.length !== output.sources.length) flags.push("invalid-sources-dropped");

  if (output.kind === "answer" && validSources.length === 0) {
    flags.push("answer-without-source");
    return { kind: "unknown", answer: templateAnswer("unknown", language), sources: [], known: false, language, guardFlags: flags };
  }

  if (text.length === 0) {
    flags.push("empty-answer");
    const template = output.kind === "declined" ? "blocked" : "unknown";
    return { kind: output.kind, answer: templateAnswer(template, language), sources: [], known: false, language, guardFlags: flags };
  }

  const answer = text.length > MAX_ANSWER_CHARS ? `${text.slice(0, MAX_ANSWER_CHARS)}…` : text;
  if (answer !== text) flags.push("truncated");

  return {
    kind: output.kind,
    answer,
    sources: output.kind === "declined" ? [] : validSources,
    known: output.kind === "answer",
    language,
    guardFlags: flags,
  };
}
