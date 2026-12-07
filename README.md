# Recruitment agent — Kacper Margol

An AI agent that answers recruiters' questions about Kacper Margol: experience, projects, skills, limitations, availability and contact. It answers only from his approved CV materials, says plainly when something is not covered, and cites the knowledge-base section behind every answer.

- **Web chat** for people: `https://agent.kacpermargol.eu` (access code required)
- **REST** for agents: `POST /api/v1/ask`, spec at [`/openapi.json`](https://agent.kacpermargol.eu/openapi.json)
- **MCP** (Streamable HTTP): `/api/mcp`, tool `ask_about_kacper`
- **A2A**: Agent Card at `/.well-known/agent-card.json`, JSON-RPC at `/api/a2a` (`SendMessage` 1.0, `message/send` 0.3)
- Human-readable docs: [`/docs`](https://agent.kacpermargol.eu/docs)

All four entry points call the same `answer()` core through the same pipeline: token check, rate limits, cost budget, input validation, output guard. There is no weaker side door. Architecture and decisions: [ARCHITECTURE.md](ARCHITECTURE.md).

## Quick start for an agent

```bash
curl -X POST https://agent.kacpermargol.eu/api/v1/ask \
  -H "Authorization: Bearer $MKM_TOKEN" \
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

`known: false` means the materials do not cover the question; the agent does not guess. `kind` is `answer`, `unknown` or `declined`.

MCP client config:

```json
{
  "mcpServers": {
    "kacper-margol": {
      "url": "https://agent.kacpermargol.eu/api/mcp",
      "headers": { "Authorization": "Bearer <MKM_TOKEN>" }
    }
  }
}
```

Tokens go only in the `Authorization` header, never in the URL. Limits per token: 10 questions a minute, 300 a day, 3 in parallel; questions up to 2000 characters.

## Running locally

Requirements: Node.js 22+, an Anthropic API key. Supabase is optional locally (an in-memory store is used without it).

```bash
npm install
cp .env.example .env.local   # fill in the values; see comments in the file
npm run dev                   # http://localhost:3000
```

Without Supabase, set `DEV_ACCESS_TOKEN` in `.env.local` to a token generated with `node -e "console.log('kma_'+require('crypto').randomBytes(32).toString('base64url'))"`; it works as both the chat code and the API token in development only.

| Command | What it does |
|---|---|
| `npm test` | Unit and route tests (Vitest, no network, fake model) |
| `npm run eval` | 44 control questions against the real model; fails below the thresholds |
| `npm run typecheck`, `npm run lint` | TypeScript and ESLint |
| `npm run token -- create --label mkm-agent --scopes api --expires 2027-01-31` | Issues a token (`chat`, `api` or `chat,api`; printed once, stored as a SHA-256 hash) |
| `npm run token -- list` / `revoke --label mkm-agent` | Lists or revokes tokens |

## Deployment

Vercel (Node.js runtime) + Supabase Postgres.

1. Apply `supabase/migrations/0001_init.sql` and `0002_spend_reserve.sql` in the Supabase SQL editor.
2. Set the environment variables from `.env.example` in Vercel, plus `CRON_SECRET`. Keys live only there and in the owner's `.env.local`.
3. Deploy, then issue tokens with `npm run token`.

`AGENT_DISABLED=1` switches every entry point off without a redeploy of code (env change only).

## Privacy

Conversations are logged for 30 days (question, answer, flags, cost; IP only as a salted hash) to watch for abuse and quality, then deleted by a daily job. The knowledge base contains no address, no third-party data and no client names.
