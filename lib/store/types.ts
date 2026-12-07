export type TokenScope = "chat" | "api";

export interface TokenRecord {
  id: string;
  label: string;
  scopes: TokenScope[];
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface RateResult {
  allowed: boolean;
  count: number;
  resetAt: Date;
}

export interface SpendStatus {
  todayUsd: number;
  totalUsd: number;
}

export type Channel = "chat" | "rest" | "mcp" | "a2a";

export interface InteractionLog {
  tokenLabel: string;
  channel: Channel;
  question: string;
  answer: string;
  kind: string;
  sources: string[];
  costUsd: number;
  flags: string[];
  ipHash: string;
  latencyMs: number;
}

/**
 * Persistence used by the request pipeline. Supabase in production,
 * an in-memory implementation in tests and local development.
 */
export interface Store {
  findTokenByHash(tokenHash: string): Promise<TokenRecord | null>;
  findTokenById(id: string): Promise<TokenRecord | null>;
  /**
   * Fixed-window counter. cost > 0 increments only when the result stays within the limit;
   * cost = 0 only checks (count < limit).
   */
  hitRateLimit(key: string, windowSeconds: number, limit: number, cost: number): Promise<RateResult>;
  /** Returns a slot id, or null when `max` slots for `key` are already taken. */
  acquireSlot(key: string, max: number, ttlSeconds: number): Promise<string | null>;
  releaseSlot(slotId: string): Promise<void>;
  getSpend(): Promise<SpendStatus>;
  /**
   * Atomically books `usd` against today's spend if the daily and total limits still allow it.
   * Returns false (and books nothing) when the booking would cross a limit.
   */
  reserveSpend(usd: number, dailyLimitUsd: number, totalLimitUsd: number): Promise<boolean>;
  /** Adds (or, with a negative amount, gives back) spend for today. */
  addSpend(usd: number): Promise<void>;
  logInteraction(entry: InteractionLog): Promise<void>;
  /** Liveness check + retention cleanup. Returns number of deleted log rows. */
  maintenance(retentionDays: number): Promise<number>;
}
