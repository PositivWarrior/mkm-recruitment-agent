import { randomUUID } from "node:crypto";
import type { InteractionLog, RateResult, SpendStatus, Store, TokenRecord } from "@/lib/store/types";

interface Counter {
  windowStart: number;
  count: number;
}

/** In-memory Store for tests and local development. Not shared between serverless instances. */
export class MemoryStore implements Store {
  private readonly tokens = new Map<string, TokenRecord & { hash: string }>();
  private readonly counters = new Map<string, Counter>();
  private readonly slots = new Map<string, { key: string; expiresAt: number }>();
  private spendByDay = new Map<string, number>();
  readonly logs: InteractionLog[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  addToken(hash: string, record: TokenRecord): void {
    this.tokens.set(record.id, { ...record, hash });
  }

  async findTokenByHash(tokenHash: string): Promise<TokenRecord | null> {
    for (const t of this.tokens.values()) if (t.hash === tokenHash) return stripHash(t);
    return null;
  }

  async findTokenById(id: string): Promise<TokenRecord | null> {
    const t = this.tokens.get(id);
    return t ? stripHash(t) : null;
  }

  async hitRateLimit(key: string, windowSeconds: number, limit: number, cost: number): Promise<RateResult> {
    const now = this.now();
    const windowMs = windowSeconds * 1000;
    const existing = this.counters.get(key);
    const current = existing && existing.windowStart + windowMs > now ? existing : { windowStart: now, count: 0 };
    const resetAt = new Date(current.windowStart + windowMs);
    if (cost === 0) {
      this.counters.set(key, current);
      return { allowed: current.count < limit, count: current.count, resetAt };
    }
    if (current.count + cost > limit) {
      this.counters.set(key, current);
      return { allowed: false, count: current.count, resetAt };
    }
    const updated = { ...current, count: current.count + cost };
    this.counters.set(key, updated);
    return { allowed: true, count: updated.count, resetAt };
  }

  async acquireSlot(key: string, max: number, ttlSeconds: number): Promise<string | null> {
    const now = this.now();
    for (const [id, s] of this.slots) if (s.expiresAt <= now) this.slots.delete(id);
    const taken = [...this.slots.values()].filter((s) => s.key === key).length;
    if (taken >= max) return null;
    const id = randomUUID();
    this.slots.set(id, { key, expiresAt: now + ttlSeconds * 1000 });
    return id;
  }

  async releaseSlot(slotId: string): Promise<void> {
    this.slots.delete(slotId);
  }

  async getSpend(): Promise<SpendStatus> {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    let total = 0;
    for (const v of this.spendByDay.values()) total += v;
    return { todayUsd: this.spendByDay.get(today) ?? 0, totalUsd: total };
  }

  async reserveSpend(usd: number, dailyLimitUsd: number, totalLimitUsd: number): Promise<boolean> {
    // Single-threaded event loop: no await between the check and the booking, so this is atomic.
    const today = new Date(this.now()).toISOString().slice(0, 10);
    let total = 0;
    for (const v of this.spendByDay.values()) total += v;
    const todayUsd = this.spendByDay.get(today) ?? 0;
    if (todayUsd + usd > dailyLimitUsd || total + usd > totalLimitUsd) return false;
    const next = new Map(this.spendByDay);
    next.set(today, todayUsd + usd);
    this.spendByDay = next;
    return true;
  }

  async addSpend(usd: number): Promise<void> {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const next = new Map(this.spendByDay);
    next.set(today, (next.get(today) ?? 0) + usd);
    this.spendByDay = next;
  }

  async logInteraction(entry: InteractionLog): Promise<void> {
    this.logs.push(entry);
  }

  async maintenance(): Promise<number> {
    return 0;
  }
}

function stripHash(t: TokenRecord & { hash: string }): TokenRecord {
  return { id: t.id, label: t.label, scopes: t.scopes, expiresAt: t.expiresAt, revokedAt: t.revokedAt };
}
