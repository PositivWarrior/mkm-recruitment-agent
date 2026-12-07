import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { InteractionLog, RateResult, SpendStatus, Store, TokenRecord, TokenScope } from "@/lib/store/types";

interface TokenRow {
  id: string;
  label: string;
  scopes: string[];
  expires_at: string;
  revoked_at: string | null;
}

const TOKEN_COLUMNS = "id,label,scopes,expires_at,revoked_at";

function toRecord(row: TokenRow): TokenRecord {
  return {
    id: row.id,
    label: row.label,
    scopes: row.scopes.filter((s): s is TokenScope => s === "chat" || s === "api"),
    expiresAt: new Date(row.expires_at),
    revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
  };
}

function fail(operation: string, message: string): never {
  throw new Error(`store.${operation} failed: ${message}`);
}

export class SupabaseStore implements Store {
  private readonly db: SupabaseClient;

  constructor(url: string, secretKey: string) {
    this.db = createClient(url, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async findTokenByHash(tokenHash: string): Promise<TokenRecord | null> {
    const { data, error } = await this.db
      .from("access_tokens")
      .select(TOKEN_COLUMNS)
      .eq("token_hash", tokenHash)
      .maybeSingle<TokenRow>();
    if (error) fail("findTokenByHash", error.message);
    return data ? toRecord(data) : null;
  }

  async findTokenById(id: string): Promise<TokenRecord | null> {
    const { data, error } = await this.db.from("access_tokens").select(TOKEN_COLUMNS).eq("id", id).maybeSingle<TokenRow>();
    if (error) fail("findTokenById", error.message);
    return data ? toRecord(data) : null;
  }

  async hitRateLimit(key: string, windowSeconds: number, limit: number, cost: number): Promise<RateResult> {
    const { data, error } = await this.db.rpc("rl_hit", {
      p_key: key,
      p_window_seconds: windowSeconds,
      p_limit: limit,
      p_cost: cost,
    });
    if (error) fail("hitRateLimit", error.message);
    const row = (data as Array<{ allowed: boolean; current_count: number; reset_at: string }>)[0];
    if (!row) fail("hitRateLimit", "empty result");
    return { allowed: row.allowed, count: row.current_count, resetAt: new Date(row.reset_at) };
  }

  async acquireSlot(key: string, max: number, ttlSeconds: number): Promise<string | null> {
    const { data, error } = await this.db.rpc("slot_acquire", { p_key: key, p_max: max, p_ttl_seconds: ttlSeconds });
    if (error) fail("acquireSlot", error.message);
    return (data as string | null) ?? null;
  }

  async releaseSlot(slotId: string): Promise<void> {
    const { error } = await this.db.from("inflight_slots").delete().eq("id", slotId);
    if (error) fail("releaseSlot", error.message);
  }

  async getSpend(): Promise<SpendStatus> {
    const { data, error } = await this.db.rpc("spend_status");
    if (error) fail("getSpend", error.message);
    const row = (data as Array<{ today_usd: number | string; total_usd: number | string }>)[0];
    return { todayUsd: Number(row?.today_usd ?? 0), totalUsd: Number(row?.total_usd ?? 0) };
  }

  async reserveSpend(usd: number, dailyLimitUsd: number, totalLimitUsd: number): Promise<boolean> {
    const { data, error } = await this.db.rpc("spend_reserve", { p_usd: usd, p_daily: dailyLimitUsd, p_total: totalLimitUsd });
    if (error) fail("reserveSpend", error.message);
    return data === true;
  }

  async addSpend(usd: number): Promise<void> {
    const { error } = await this.db.rpc("spend_add", { p_usd: usd });
    if (error) fail("addSpend", error.message);
  }

  async logInteraction(entry: InteractionLog): Promise<void> {
    const { error } = await this.db.from("interactions").insert({
      token_label: entry.tokenLabel,
      channel: entry.channel,
      question: entry.question,
      answer: entry.answer,
      kind: entry.kind,
      sources: entry.sources,
      cost_usd: entry.costUsd,
      flags: entry.flags,
      ip_hash: entry.ipHash,
      latency_ms: entry.latencyMs,
    });
    if (error) fail("logInteraction", error.message);
  }

  async maintenance(retentionDays: number): Promise<number> {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    const { count, error } = await this.db.from("interactions").delete({ count: "exact" }).lt("created_at", cutoff);
    if (error) fail("maintenance", error.message);
    const staleCounters = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const { error: counterError } = await this.db.from("rate_counters").delete().lt("window_start", staleCounters);
    if (counterError) fail("maintenance", counterError.message);
    return count ?? 0;
  }
}
