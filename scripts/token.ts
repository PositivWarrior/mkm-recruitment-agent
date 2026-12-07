/**
 * Local token administration (never exposed over HTTP).
 *   npm run token -- create --label mkm-agent --scopes api --expires 2027-01-31
 *   npm run token -- list
 *   npm run token -- revoke --label mkm-agent
 * Needs SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local. The raw token is printed once and never stored.
 */
import { createClient } from "@supabase/supabase-js";
import { generateToken, hashToken } from "../lib/auth";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set in .env.local");
  const db = createClient(url, key, { auth: { persistSession: false } });
  const command = process.argv[2];

  if (command === "create") {
    const label = arg("label");
    const scopes = (arg("scopes") ?? "api").split(",").map((s) => s.trim());
    const expires = arg("expires") ?? "2027-01-31";
    if (!label) throw new Error("--label is required");
    if (!scopes.every((s) => s === "chat" || s === "api")) throw new Error("--scopes must be chat, api or chat,api");
    const expiresAt = new Date(`${expires}T23:59:59Z`);
    if (Number.isNaN(expiresAt.getTime())) throw new Error("--expires must be YYYY-MM-DD");
    const token = generateToken();
    const { error } = await db.from("access_tokens").insert({ label, token_hash: hashToken(token), scopes, expires_at: expiresAt.toISOString() });
    if (error) throw new Error(error.message);
    process.stdout.write(`label:   ${label}\nscopes:  ${scopes.join(",")}\nexpires: ${expiresAt.toISOString()}\ntoken:   ${token}\n(shown once; only its SHA-256 hash is stored)\n`);
    return;
  }
  if (command === "list") {
    const { data, error } = await db.from("access_tokens").select("label,scopes,expires_at,revoked_at,created_at").order("created_at");
    if (error) throw new Error(error.message);
    console.table(data);
    return;
  }
  if (command === "revoke") {
    const label = arg("label");
    if (!label) throw new Error("--label is required");
    const { data, error } = await db.from("access_tokens").update({ revoked_at: new Date().toISOString() }).eq("label", label).select("label");
    if (error) throw new Error(error.message);
    process.stdout.write(data?.length ? `revoked: ${label}\n` : `no token with label ${label}\n`);
    return;
  }
  throw new Error("usage: token create|list|revoke");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
