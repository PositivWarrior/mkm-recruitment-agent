/** USD per 1M tokens. Claude Haiku 5.5 rates (prompts up to 100K tokens). */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
};

const CACHE_WRITE_MULTIPLIER = 1.25;
const CACHE_READ_MULTIPLIER = 0.1;

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

/** Cost of one call. Unknown models are priced at the most expensive known rate (fail safe). */
export function costUsd(model: string, usage: TokenUsage): number {
  const price = PRICES[model] ?? { input: 2, output: 10 };
  const perToken = (perMillion: number) => perMillion / 1_000_000;
  const input = usage.input_tokens * perToken(price.input);
  const cacheWrite = (usage.cache_creation_input_tokens ?? 0) * perToken(price.input) * CACHE_WRITE_MULTIPLIER;
  const cacheRead = (usage.cache_read_input_tokens ?? 0) * perToken(price.input) * CACHE_READ_MULTIPLIER;
  const output = usage.output_tokens * perToken(price.output);
  return input + cacheWrite + cacheRead + output;
}

/** Upper bound for one call: every input token billed at the cache-write rate, plus the full output budget. */
export function worstCaseCostUsd(model: string, maxInputTokens: number, maxOutputTokens: number): number {
  return costUsd(model, { input_tokens: 0, cache_creation_input_tokens: maxInputTokens, output_tokens: maxOutputTokens });
}
