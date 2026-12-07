import { env, isProduction } from "@/lib/config";
import { hashToken } from "@/lib/auth";
import { MemoryStore } from "@/lib/store/memory";
import { SupabaseStore } from "@/lib/store/supabase";
import type { Store } from "@/lib/store/types";

let instance: Store | null = null;

/**
 * Supabase when configured. Without Supabase the app refuses to run in production (fail closed);
 * in development it uses an in-memory store with DEV_ACCESS_TOKEN as the only token.
 */
export function getStore(): Store {
  if (instance) return instance;
  const e = env();
  if (e.SUPABASE_URL && e.SUPABASE_SECRET_KEY) {
    instance = new SupabaseStore(e.SUPABASE_URL, e.SUPABASE_SECRET_KEY);
    return instance;
  }
  if (isProduction()) {
    throw new Error("Supabase is not configured");
  }
  const memory = new MemoryStore();
  if (e.DEV_ACCESS_TOKEN) {
    memory.addToken(hashToken(e.DEV_ACCESS_TOKEN), {
      id: "00000000-0000-0000-0000-000000000001",
      label: "dev-local",
      scopes: ["chat", "api"],
      expiresAt: new Date(Date.now() + 365 * 24 * 3600 * 1000),
      revokedAt: null,
    });
  }
  instance = memory;
  return instance;
}

/** For tests only. */
export function setStore(store: Store | null): void {
  instance = store;
}
