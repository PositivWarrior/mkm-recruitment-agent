import { z } from "zod";

/** Fixed application title. Not configurable at runtime and never derived from model output. */
export const APP_TITLE = "Kacper Margol — agent rekrutacyjny";

export const LIMITS = {
  questionMaxChars: 2000,
  historyMaxMessages: 16, // 8 exchanges
  historyItemMaxChars: 4000,
  /** Longest history a client may send; only the last historyMaxMessages reach the model. */
  historyMaxItems: 50,
  bodyMaxBytes: 32 * 1024,
  perTokenPerMinute: 10,
  perTokenPerDay: 300,
  perIpPerMinute: 30,
  loginAttemptsPerWindow: 5,
  loginWindowSeconds: 15 * 60,
  authFailuresPerWindow: 20,
  authFailureWindowSeconds: 15 * 60,
  concurrentPerToken: 3,
  slotTtlSeconds: 60,
  sessionTtlSeconds: 12 * 60 * 60,
  logRetentionDays: 30,
} as const;

export const LLM = {
  maxTokens: 1500,
  effort: "low" as const,
  timeoutMs: 25_000,
  maxRetries: 1,
  /** Upper bound of one call's cost, reserved before calling the model. */
  maxCallCostUsd: 0.01,
};

const EnvSchema = z.object({
  NODE_ENV: z.string().default("development"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-haiku-5-5"),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_SECRET_KEY: z.string().optional(),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 chars"),
  PROMPT_CANARY: z.string().min(12, "PROMPT_CANARY must be at least 12 chars"),
  IP_HASH_SALT: z.string().min(16),
  BUDGET_DAILY_USD: z.coerce.number().positive().default(1),
  BUDGET_TOTAL_USD: z.coerce.number().positive().default(3),
  AGENT_DISABLED: z.string().optional(),
  APP_URL: z.string().url().default("http://localhost:3000").transform((url) => url.replace(/\/$/, "")),
  CRON_SECRET: z.string().optional(),
  /** Local development only: a token accepted by the in-memory store when Supabase is not configured. */
  DEV_ACCESS_TOKEN: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid server configuration (${fields})`);
  }
  cached = parsed.data;
  return cached;
}

/** For tests only. */
export function resetEnvCache(): void {
  cached = null;
}

export function isProduction(): boolean {
  return env().NODE_ENV === "production";
}

export function isAgentDisabled(): boolean {
  const flag = env().AGENT_DISABLED;
  return flag === "1" || flag === "true";
}
