"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

type Kind = "answer" | "unknown" | "declined";

type Message =
  | { id: string; role: "user"; content: string }
  | { id: string; role: "assistant"; content: string; kind: Kind; sources: string[] }
  | { id: string; role: "error"; content: string };

const MAX_CHARS = 2000;

const SUGGESTIONS = [
  "Jakie doświadczenie ma Kacper z n8n i RAG?",
  "Czy Kacper jest seniorem?",
  "Od kiedy może zacząć i w jakim trybie?",
  "What did Kacper build with ElevenLabs voice agents?",
];

const KIND_LABEL: Record<Kind, string | null> = {
  answer: null,
  unknown: "brak w materiałach",
  declined: "poza zakresem",
};

function errorText(status: number, message: string | undefined): string {
  if (status === 401) return "Sesja wygasła. Odśwież stronę i zaloguj się ponownie.";
  if (status === 429) return message ?? "Limit zapytań został osiągnięty. Spróbuj za chwilę.";
  if (status === 503) return "Agent jest chwilowo wyłączony.";
  return message ?? "Coś poszło nie tak. Spróbuj ponownie.";
}

export function Chat() {
  const router = useRouter();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [isPending, setIsPending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isPending]);

  async function ask(question: string) {
    const trimmed = question.trim();
    if (!trimmed || isPending) return;
    const history = messages
      .filter((m): m is Extract<Message, { role: "user" | "assistant" }> => m.role !== "error")
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "user", content: trimmed }]);
    setDraft("");
    setIsPending(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed, history }),
      });
      const data = (await res.json().catch(() => null)) as
        | { answer: string; kind: Kind; sources: string[] }
        | { error?: { message?: string } }
        | null;
      if (res.ok && data && "answer" in data) {
        setMessages((prev) => [
          ...prev,
          { id: crypto.randomUUID(), role: "assistant", content: data.answer, kind: data.kind, sources: data.sources },
        ]);
      } else {
        const message = data && "error" in data ? data.error?.message : undefined;
        setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "error", content: errorText(res.status, message) }]);
      }
    } catch {
      setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "error", content: "Brak połączenia z serwerem." }]);
    } finally {
      setIsPending(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void ask(draft);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void ask(draft);
    }
  }

  async function handleLogout() {
    await fetch("/api/session", { method: "DELETE" }).catch(() => undefined);
    router.refresh();
  }

  return (
    <section className="flex min-h-[70dvh] flex-col md:min-h-[calc(100dvh-6rem)]" aria-label="Rozmowa z agentem">
      <div className="mb-4 flex items-center justify-between border-b border-rule pb-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-ink-soft">Rozmowa</p>
        <button type="button" onClick={handleLogout} className="text-xs text-ink-soft underline-offset-4 hover:text-ink hover:underline">
          Wyloguj
        </button>
      </div>

      <div className="flex-1 space-y-5" aria-live="polite">
        {messages.length === 0 && (
          <div className="rise">
            <p className="font-display text-2xl leading-snug md:text-3xl">O co chcesz zapytać?</p>
            <ul className="mt-5 flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => void ask(s)}
                    className="rounded-full border border-rule bg-card px-3.5 py-1.5 text-left text-sm transition-colors hover:border-accent hover:text-accent"
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {messages.map((m) => {
          if (m.role === "user") {
            return (
              <div key={m.id} className="rise flex justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap rounded-[var(--radius-lg)] rounded-br-sm bg-ink px-4 py-2.5 text-[15px] text-paper">
                  {m.content}
                </p>
              </div>
            );
          }
          if (m.role === "error") {
            return (
              <p key={m.id} role="alert" className="rise rounded-[var(--radius-sm)] border border-danger/30 bg-card px-4 py-2.5 text-sm text-danger">
                {m.content}
              </p>
            );
          }
          const badge = KIND_LABEL[m.kind];
          return (
            <article key={m.id} className="rise max-w-[92%] rounded-[var(--radius-lg)] rounded-bl-sm border border-rule bg-card px-4 py-3 shadow-[var(--shadow)]">
              {badge && (
                <p className="mb-2 inline-block rounded-full bg-warn-soft px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-warn">
                  {badge}
                </p>
              )}
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{m.content}</p>
              {m.sources.length > 0 && (
                <p className="mt-3 flex flex-wrap gap-1.5 border-t border-rule pt-2 font-mono text-[11px] text-ink-soft">
                  <span>źródła:</span>
                  {m.sources.map((s) => (
                    <span key={s} className="rounded bg-accent-soft px-1.5 py-0.5 text-accent">
                      {s}
                    </span>
                  ))}
                </p>
              )}
            </article>
          );
        })}

        {isPending && (
          <p className="typing flex gap-1 px-1 text-2xl leading-none text-ink-soft" aria-label="Agent pisze">
            <span>·</span>
            <span>·</span>
            <span>·</span>
          </p>
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={handleSubmit} className="sticky bottom-0 mt-6 bg-paper/90 pb-2 pt-3 backdrop-blur">
        <div className="flex items-end gap-2 rounded-[var(--radius-lg)] border border-rule bg-card p-2 shadow-[var(--shadow)] focus-within:border-accent">
          <label htmlFor="question" className="sr-only">
            Pytanie
          </label>
          <textarea
            id="question"
            rows={2}
            maxLength={MAX_CHARS}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Zadaj pytanie o Kacpra (PL lub EN)…"
            className="max-h-48 min-h-11 flex-1 resize-y bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-ink-soft/70"
          />
          <button
            type="submit"
            disabled={isPending || draft.trim().length === 0}
            className="rounded-[var(--radius-sm)] bg-accent px-4 py-2 text-sm font-medium text-white transition-[transform,opacity] hover:opacity-90 active:translate-y-px disabled:opacity-40"
          >
            Wyślij
          </button>
        </div>
        <p className="mt-1.5 px-1 text-right font-mono text-[10px] text-ink-soft">
          {draft.length}/{MAX_CHARS}
        </p>
      </form>
    </section>
  );
}
