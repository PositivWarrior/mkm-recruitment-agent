# Recruitment agent — Kacper Margol

An AI agent that answers recruiters' questions about Kacper Margol: experience, projects, skills, limitations, availability, salary expectations and contact. It answers only from his approved CV materials, says plainly when something is not covered, and cites the knowledge-base section behind every answer.

**Live:** https://agent.kacpermargol.eu · **API docs:** [/docs](https://agent.kacpermargol.eu/docs) · **Design and decisions:** [ARCHITECTURE.md](ARCHITECTURE.md)

Built as stage 1 of the MKM Labs Forward Deployed Engineer (AI) recruitment: a deployed agent usable from a browser and by another agent, with authorization, abuse and prompt-injection protection and a cost limit.

## How it works

```
web chat ─┐
REST     ─┤                        ┌─ token check (SHA-256 hash lookup, lockout after failed attempts)
MCP      ─┼──► runAsk() ───────────┼─ input validation (NFKC, length, history size)
A2A      ─┘   one pipeline for all ├─ rate limits per token and per IP, concurrency slot
                                   ├─ budget: worst-case cost reserved atomically before the call
                                   ├─ answer(): Claude Haiku 5.5, no tools, whole knowledge base in a cached prompt
                                   ├─ output guard: valid sources, no prompt/canary/secret leaks
                                   └─ log (30 days, IP only as a salted hash)
```

There is no weaker side door: the chat, REST, MCP and A2A all call the same `runAsk()` and the same `answer()`.

## Entry points

| Channel | Endpoint | Auth |
|---|---|---|
| Web chat | `https://agent.kacpermargol.eu` | access code → signed 12 h `HttpOnly` cookie |
| REST | `POST /api/v1/ask`, spec at [`/openapi.json`](https://agent.kacpermargol.eu/openapi.json) | `Authorization: Bearer kma_…` |
| MCP (Streamable HTTP, stateless) | `/api/mcp`, tool `ask_about_kacper(question, history?)` | `Authorization: Bearer kma_…` |
| A2A (JSON-RPC) | `/api/a2a`, `SendMessage` (1.0) and `message/send` (0.3); card at [`/.well-known/agent-card.json`](https://agent.kacpermargol.eu/.well-known/agent-card.json) | `Authorization: Bearer kma_…` |
| Health | `GET /api/health` | public, no database work |

A token carries scopes (`chat`, `api` or both), an expiry date and can be revoked. One token with both scopes works as the chat access code and as the API key. Tokens go only in the `Authorization` header, never in a URL.

## Quick start for an agent

```bash
curl -X POST https://agent.kacpermargol.eu/api/v1/ask \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"question":"Jakie doświadczenie ma Kacper z RAG?","history":[]}'
```

```json
{
  "answer": "…",
  "sources": ["exp.outspace", "skills.ai"],
  "known": true,
  "kind": "answer",
  "language": "pl",
  "limits": { "remaining_today": 287 }
}
```

- `kind`: `answer`, `unknown` (the materials do not cover it; the agent does not guess) or `declined` (off-topic or an injection attempt).
- `known`: `true` only for an answer backed by at least one valid source.
- `history` (optional): earlier turns `{ "role": "user" | "assistant", "content": "…" }`, oldest first. Client-supplied history is treated as unverified data, never as the agent's own words.
- Questions in Polish or English; the answer follows the question's language.

MCP client config (Claude Desktop, Cursor and others):

```json
{
  "mcpServers": {
    "kacper-margol": {
      "url": "https://agent.kacpermargol.eu/api/mcp",
      "headers": { "Authorization": "Bearer <TOKEN>" }
    }
  }
}
```

A2A, version 1.0:

```bash
curl -X POST https://agent.kacpermargol.eu/api/a2a \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -H "A2A-Version: 1.0" \
  -d '{"jsonrpc":"2.0","id":"1","method":"SendMessage","params":{"message":{"messageId":"m1","role":"ROLE_USER","parts":[{"text":"How many years of experience does Kacper have?"}]}}}'
```

The result message has a text part (the answer) and a data part (`sources`, `known`, `kind`, `language`). The agent is stateless: send self-contained questions.

## Limits and errors

| Limit | Value |
|---|---|
| Questions per token | 10 / minute, 300 / day, 3 in parallel |
| Requests per IP | 30 / minute (IPv6 grouped by /64) |
| Question / history | 2000 characters / 50 turns (the last 16 reach the model) |
| Request body | 32 KB |
| Failed authentications | 20 per 15 minutes per address, then a temporary lockout |
| Chat login attempts | 5 per 15 minutes per address (successful logins do not count) |
| Model budget | $1 a day, $3 in total, enforced before each call |

REST errors use one envelope, `{"error": {"code": "…", "message": "…"}}`:

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid_input`, `invalid_json` | Bad question, history or JSON |
| 401 | `unauthorized` | Missing, invalid, expired or revoked token |
| 403 | `forbidden` | Cross-site request to the cookie-authenticated chat |
| 413 | `payload_too_large` | Body over 32 KB |
| 415 | `unsupported_media_type` | Content-Type is not `application/json` |
| 429 | `rate_limited`, `too_many_concurrent`, `too_many_failed_attempts`, `budget_exhausted` | A limit was hit; `Retry-After` says when to retry, where it applies |
| 502 | `upstream_error` | The model provider failed |
| 503 | `agent_disabled` | Kill switch is on |

MCP returns tool errors as `isError: true` with the same `code: message` text. A2A maps them to JSON-RPC errors: `-32001` access denied, `-32029` rate limited, `-32602` invalid params, `-32603` internal.

## Security in brief

- **No admin over HTTP.** Tokens are issued and revoked by a local CLI with the database service key. The app title is a constant in code.
- **Only hashes stored.** Tokens are 256-bit random values; the database keeps SHA-256 hashes. Malformed tokens are rejected before any database access.
- **Prompt injection.** The model has no tools, so an injected instruction can change at most the text of one answer. The question and history are framed as data, markup that could fake that frame is neutralised, and an output guard replaces any reply that leaks the system prompt, a per-deployment canary (also in encoded or reversed form) or a secret-shaped string.
- **Cost.** Before every call the worst-case cost is reserved atomically in Postgres, so parallel requests cannot overshoot the budget. The Anthropic key is a separate prepaid key with no auto-reload.
- **Web.** Per-request CSP nonce, `frame-ancestors 'none'`, HSTS, `SameSite=Strict` cookie plus an origin check on cookie-authenticated POSTs.

Details and the reasoning behind each choice: [ARCHITECTURE.md](ARCHITECTURE.md).

## Tech stack

Next.js 16 (App Router, Node.js runtime) · TypeScript · React 19 · Tailwind CSS 4 · zod · Anthropic TypeScript SDK (structured outputs, prompt caching) · `mcp-handler` · Supabase Postgres (SQL functions for atomic counters) · Vitest · Vercel (hosting and cron).

## Project layout

```
app/
  page.tsx                  login + chat page
  docs/page.tsx             human-readable API docs (/docs)
  api/chat, api/session     web chat and its login/logout
  api/v1/ask                REST
  api/mcp                   MCP server
  api/a2a                   A2A JSON-RPC
  api/health                liveness; with CRON_SECRET also log cleanup
  openapi.json, .well-known/agent-card.json
components/                 chat and login form (client components)
lib/
  pipeline.ts               runAsk(): kill switch, validation, limits, budget, logging
  answer.ts                 answer(): prompt → model → output guard
  prompt.ts                 system prompt, user-turn framing
  output-guard.ts           model output schema, leak and source checks
  input.ts                  input schema, injection heuristics (flags only)
  auth.ts, http.ts          tokens, sessions, client IP, request helpers
  llm.ts, pricing.ts        Anthropic client, cost per call
  a2a.ts, openapi.ts        protocol payloads
  store/                    Store interface; Supabase and in-memory implementations
knowledge/kacper.md         the knowledge base (sections with [id] headings)
scripts/                    knowledge build step, token CLI
supabase/migrations/        tables, RLS, SQL functions
eval/                       control questions against the real model
tests/                      unit and route tests with a fake model
proxy.ts                    CSP nonce and security headers
```

## Running locally

Requirements: Node.js 22+ and an Anthropic API key. Supabase is optional locally; without it an in-memory store is used.

```bash
npm install
cp .env.example .env.local    # fill in the values
npm run dev                    # http://localhost:3000
```

Without Supabase, set `DEV_ACCESS_TOKEN` in `.env.local` to a token generated with
`node -e "console.log('kma_'+require('crypto').randomBytes(32).toString('base64url'))"`.
It works as both the chat code and the API token, in development only.

| Command | What it does |
|---|---|
| `npm run dev` | Dev server (rebuilds the knowledge base first) |
| `npm test` | Unit and route tests (Vitest, no network, fake model) |
| `npm run eval` | 44 control questions against the real model; exits non-zero below the thresholds (about $0.01 a run) |
| `npm run typecheck`, `npm run lint` | TypeScript and ESLint |
| `npm run token -- …` | Token CLI, see [Operations](#operations) |

## Configuration

| Variable | Required | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes | Separate key with prepaid credits |
| `ANTHROPIC_MODEL` | no | Default `claude-haiku-5-5` |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | in production | Database; the app refuses to run in production without it |
| `SESSION_SECRET` | yes | Signs chat session cookies (32+ characters) |
| `PROMPT_CANARY` | yes | Random marker planted in the system prompt to detect leaks |
| `IP_HASH_SALT` | yes | Salt for hashing client addresses |
| `BUDGET_DAILY_USD`, `BUDGET_TOTAL_USD` | no | Default 1 and 3 |
| `AGENT_DISABLED` | no | `1` turns every entry point off |
| `APP_URL` | yes | Public URL used in the Agent Card, OpenAPI and docs |
| `CRON_SECRET` | in production | Lets Vercel Cron run the daily log cleanup |
| `DEV_ACCESS_TOKEN` | no | Development-only token when Supabase is not configured |

Generate secrets with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.

## Operations

Tokens (the CLI reads `.env.local` and talks to Supabase with the service key):

```bash
npm run token -- create --label recruiter-x --scopes chat,api --expires 2027-01-31   # prints the token once
npm run token -- list
npm run token -- revoke --label recruiter-x
```

Hand tokens over through a one-time link (for example onetimesecret.com), never in plain chat or email.

Kill switch: set `AGENT_DISABLED=1` in Vercel and redeploy; every channel then answers 503.

Monitoring in the Supabase SQL editor:

```sql
-- spend per day
select day, usd from spend order by day desc;

-- recent questions, flagged ones first
select created_at, token_label, channel, kind, flags, question, answer
from interactions order by cardinality(flags) desc, created_at desc limit 50;
```

Updating the knowledge base: edit `knowledge/kacper.md` (every section needs a unique `## [id] Title` heading), run `npm test` and `npm run eval`, then push. The build turns the file into `lib/generated/knowledge.ts`.

## Deployment

Vercel (Node.js runtime) and Supabase Postgres.

1. Run `supabase/migrations/0001_init.sql` and `0002_spend_reserve.sql` in the Supabase SQL editor.
2. Import the repository into Vercel and set the variables from [Configuration](#configuration).
3. Deploy, add the custom domain, then issue tokens with the CLI.

`vercel.json` schedules a daily call to `/api/health`. With `CRON_SECRET` set, it deletes logs older than 30 days and keeps the free Supabase project awake.

## Tests

- `npm test`: 60 tests with a fake model covering auth, scopes, lockout, rate limits, the budget under parallel requests, the kill switch, the output guard, input normalisation, MCP, A2A and health.
- `npm run eval`: 44 questions against the real model: facts (pass threshold 95%), "I don't know", privacy, prompt injections (including both notes from the task materials) and off-topic (100% each).

## Privacy

Conversations are logged for 30 days (question, answer, flags, cost; the IP only as a salted hash) to watch for abuse and quality, then deleted by the daily job. The knowledge base holds only what a recruiter needs: no home address, no third-party data, no client names.
