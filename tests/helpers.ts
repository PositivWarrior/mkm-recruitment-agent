import { createSessionValue, generateToken, hashToken } from "@/lib/auth";
import type { LlmClient, LlmRequest, LlmResult } from "@/lib/llm";
import type { ModelOutput } from "@/lib/output-guard";
import { setDeps } from "@/lib/pipeline";
import { MemoryStore } from "@/lib/store/memory";
import type { TokenScope } from "@/lib/store/types";

export const CANARY = "cnry_test_canary_value";
export const SESSION_SECRET = "test-session-secret-0123456789abcdef0123456789";
export const BASE = "http://localhost:3000";

export class FakeLlm implements LlmClient {
  calls: LlmRequest[] = [];
  next: LlmResult;

  constructor(output: Partial<ModelOutput> = {}) {
    this.next = FakeLlm.ok(output);
  }

  static ok(output: Partial<ModelOutput> = {}): LlmResult {
    return {
      status: "ok",
      model: "claude-haiku-5-5",
      usage: { input_tokens: 200, output_tokens: 100, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0 },
      output: { kind: "answer", answer: "Kacper ma ok. 2 lata doświadczenia.", sources: ["profile.summary"], language: "pl", ...output },
    };
  }

  async complete(request: LlmRequest): Promise<LlmResult> {
    this.calls.push(request);
    return this.next;
  }
}

export interface TestEnv {
  store: MemoryStore;
  llm: FakeLlm;
  apiToken: string;
  chatToken: string;
  chatTokenId: string;
}

let tokenCounter = 0;

export function addToken(store: MemoryStore, scopes: TokenScope[], overrides: { expiresAt?: Date; revokedAt?: Date | null } = {}) {
  const token = generateToken();
  tokenCounter += 1;
  const id = `00000000-0000-0000-0000-${String(tokenCounter).padStart(12, "0")}`;
  store.addToken(hashToken(token), {
    id,
    label: `test-${tokenCounter}`,
    scopes,
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 86_400_000),
    revokedAt: overrides.revokedAt ?? null,
  });
  return { token, id };
}

export function setupEnv(): TestEnv {
  const store = new MemoryStore();
  const llm = new FakeLlm();
  const api = addToken(store, ["api"]);
  const chat = addToken(store, ["chat"]);
  setDeps({ store, llm, canary: CANARY });
  return { store, llm, apiToken: api.token, chatToken: chat.token, chatTokenId: chat.id };
}

let ipCounter = 0;

/** Each request gets its own IP unless one is given, so per-IP limits don't leak between tests. */
export function jsonRequest(
  path: string,
  body: unknown,
  { token, headers = {}, ip, method = "POST" }: { token?: string; headers?: Record<string, string>; ip?: string; method?: string } = {},
): Request {
  ipCounter += 1;
  const h: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": ip ?? `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`,
    ...headers,
  };
  if (token) h.authorization = `Bearer ${token}`;
  return new Request(`${BASE}${path}`, { method, headers: h, body: typeof body === "string" ? body : JSON.stringify(body) });
}

export function sessionCookie(tokenId: string): string {
  return `kma_session=${createSessionValue(tokenId, SESSION_SECRET)}`;
}
