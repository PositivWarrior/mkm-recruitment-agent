import type { Metadata } from "next";
import Link from "next/link";
import { APP_TITLE, env, LIMITS } from "@/lib/config";

// Rendered per request so Next.js can attach the CSP nonce to its scripts.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: APP_TITLE };

function Code({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-[var(--radius-sm)] border border-rule bg-card p-4 font-mono text-[12.5px] leading-relaxed">
      <code>{children}</code>
    </pre>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="space-y-3 border-t border-rule pt-8">
      <h2 id={`${id}-h`} className="font-display text-2xl">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function DocsPage() {
  const base = env().APP_URL;

  return (
    <main className="mx-auto max-w-3xl space-y-10 px-5 py-10 md:px-8 md:py-14">
      <header className="space-y-3">
        <Link href="/" className="font-mono text-[11px] uppercase tracking-[0.18em] text-ink-soft hover:text-ink">
          ← {APP_TITLE}
        </Link>
        <h1 className="font-display text-4xl leading-tight">Dostęp programowy</h1>
        <p className="text-[15px] leading-relaxed text-ink-soft">
          Trzy wejścia dla agentów: REST, MCP i A2A. Wszystkie wołają ten sam rdzeń co czat i przechodzą przez te same
          zabezpieczenia: token, limity zapytań, budżet kosztów, walidację wejścia i kontrolę odpowiedzi. Token przekazuj
          wyłącznie w nagłówku <code className="font-mono">Authorization: Bearer …</code>, nigdy w URL.
        </p>
      </header>

      <Section id="access" title="Dostęp">
        <ul className="list-disc space-y-1.5 pl-5 text-[15px]">
          <li>Token dostajesz od Kacpra linkiem jednorazowym. Ma datę ważności i Kacper może go w każdej chwili unieważnić.</li>
          <li>
            Ten sam token działa jako kod dostępu do czatu na{" "}
            <Link className="underline underline-offset-4" href="/">
              stronie głównej
            </Link>{" "}
            i jako klucz do REST, MCP i A2A.
          </li>
          <li>Odpowiedzi powstają wyłącznie z materiałów zatwierdzonych przez Kacpra; każda wskazuje sekcję źródła.</li>
        </ul>
      </Section>

      <Section id="rest" title="REST">
        <p className="text-[15px]">
          <code className="font-mono">POST {base}/api/v1/ask</code>. Specyfikacja:{" "}
          <a className="underline underline-offset-4" href="/openapi.json">
            /openapi.json
          </a>
          .
        </p>
        <Code>{`curl -X POST ${base}/api/v1/ask \\
  -H "Authorization: Bearer $MKM_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"question":"Jakie doświadczenie ma Kacper z RAG?","history":[]}'`}</Code>
        <Code>{`{
  "answer": "…",
  "sources": ["exp.outspace", "skills.ai"],
  "known": true,
  "kind": "answer",            // answer | unknown | declined
  "language": "pl",
  "limits": { "remaining_today": 287 }
}`}</Code>
        <p className="text-sm text-ink-soft">
          <code className="font-mono">known: false</code> oznacza, że w materiałach nie ma odpowiedzi; agent wtedy nie
          zgaduje. <code className="font-mono">history</code> to opcjonalne wcześniejsze tury{" "}
          <code className="font-mono">{`{role: "user"|"assistant", content}`}</code>; serwer bierze ostatnie{" "}
          {LIMITS.historyMaxMessages}.
        </p>
      </Section>

      <Section id="mcp" title="MCP (Streamable HTTP)">
        <p className="text-[15px]">
          Endpoint <code className="font-mono">{base}/api/mcp</code>, narzędzie{" "}
          <code className="font-mono">ask_about_kacper(question, history?)</code>, zwraca tekst i{" "}
          <code className="font-mono">structuredContent</code> w tym samym kształcie co REST.
        </p>
        <Code>{`{
  "mcpServers": {
    "kacper-margol": {
      "url": "${base}/api/mcp",
      "headers": { "Authorization": "Bearer <MKM_TOKEN>" }
    }
  }
}`}</Code>
        <Code>{`curl -X POST ${base}/api/mcp \\
  -H "Authorization: Bearer $MKM_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"ask_about_kacper","arguments":{"question":"Czy Kacper zna Qdrant?"}}}'`}</Code>
      </Section>

      <Section id="a2a" title="A2A">
        <p className="text-[15px]">
          Agent Card:{" "}
          <a className="underline underline-offset-4" href="/.well-known/agent-card.json">
            /.well-known/agent-card.json
          </a>
          . Endpoint JSON-RPC <code className="font-mono">{base}/api/a2a</code>, metoda{" "}
          <code className="font-mono">SendMessage</code> (A2A 1.0) lub <code className="font-mono">message/send</code>{" "}
          (0.3). Agent jest bezstanowy: każda wiadomość powinna być samodzielnym pytaniem.
        </p>
        <Code>{`curl -X POST ${base}/api/a2a \\
  -H "Authorization: Bearer $MKM_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "A2A-Version: 1.0" \\
  -d '{"jsonrpc":"2.0","id":"1","method":"SendMessage","params":{"message":{"messageId":"m1","role":"ROLE_USER","parts":[{"text":"Ile lat doświadczenia ma Kacper?"}]}}}'`}</Code>
        <p className="text-sm text-ink-soft">
          Odpowiedź: <code className="font-mono">result.message</code> z częścią tekstową (odpowiedź) i częścią{" "}
          <code className="font-mono">data</code> (<code className="font-mono">sources</code>,{" "}
          <code className="font-mono">known</code>, <code className="font-mono">kind</code>,{" "}
          <code className="font-mono">language</code>).
        </p>
      </Section>

      <Section id="limits" title="Limity i błędy">
        <ul className="list-disc space-y-1.5 pl-5 text-[15px]">
          <li>
            {LIMITS.perTokenPerMinute} pytań na minutę i {LIMITS.perTokenPerDay} na dobę na token; maks.{" "}
            {LIMITS.concurrentPerToken} równoległe zapytania.
          </li>
          <li>
            Pytanie do {LIMITS.questionMaxChars} znaków, treść żądania do {LIMITS.bodyMaxBytes / 1024} KB.
          </li>
          <li>Twardy budżet kosztów modelu; po jego wyczerpaniu 429 z kodem budget_exhausted.</li>
          <li>
            Błędy REST mają postać <code className="font-mono">{`{"error":{"code","message"}}`}</code>:
            <ul className="mt-1.5 list-[circle] space-y-1 pl-5 text-sm">
              <li>400 invalid_input, invalid_json: złe pytanie, historia lub JSON</li>
              <li>401 unauthorized: brak tokena albo token zły, wygasły lub unieważniony</li>
              <li>413 payload_too_large, 415 unsupported_media_type</li>
              <li>
                429 rate_limited, too_many_concurrent, too_many_failed_attempts, budget_exhausted (nagłówek Retry-After
                mówi, kiedy ponowić)
              </li>
              <li>502 upstream_error: problem po stronie dostawcy modelu; 503 agent_disabled: agent wyłączony</li>
            </ul>
          </li>
          <li>
            MCP zwraca błędy narzędzia jako <code className="font-mono">isError: true</code>; A2A jako błędy JSON-RPC
            (-32001 brak dostępu, -32029 limit, -32602 złe parametry, -32603 błąd wewnętrzny).
          </li>
          <li>Wiele nieudanych prób uwierzytelnienia z jednego adresu daje czasową blokadę (429).</li>
        </ul>
      </Section>
    </main>
  );
}
