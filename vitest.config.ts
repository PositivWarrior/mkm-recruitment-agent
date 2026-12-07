import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname) } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    env: {
      NODE_ENV: "test",
      SESSION_SECRET: "test-session-secret-0123456789abcdef0123456789",
      PROMPT_CANARY: "cnry_test_canary_value",
      IP_HASH_SALT: "test-ip-salt-0123456789",
      APP_URL: "http://localhost:3000",
      BUDGET_DAILY_USD: "1",
      BUDGET_TOTAL_USD: "3",
    },
    coverage: { include: ["lib/**/*.ts", "app/api/**/*.ts"], exclude: ["lib/generated/**", "lib/store/supabase.ts", "lib/llm.ts"] },
  },
});
