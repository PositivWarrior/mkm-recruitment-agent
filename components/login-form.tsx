"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

export function LoginForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsPending(true);
    setError(null);
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (res.ok) {
        router.refresh();
        return;
      }
      setError(
        res.status === 429
          ? "Zbyt wiele prób logowania. Spróbuj ponownie za kilkanaście minut."
          : "Nieprawidłowy lub wygasły kod dostępu.",
      );
    } catch {
      setError("Brak połączenia z serwerem. Spróbuj ponownie.");
    } finally {
      setIsPending(false);
    }
  }

  return (
    <section className="rise mx-auto max-w-md rounded-[var(--radius-lg)] border border-rule bg-card p-7 shadow-[var(--shadow)] md:mt-16">
      <h2 className="font-display text-2xl">Wejście dla rekruterów</h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        Wpisz kod dostępu, który dostałeś od Kacpra. Sesja wygasa po 12 godzinach.
      </p>
      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-3">
        <label htmlFor="code" className="text-sm font-medium">
          Kod dostępu
        </label>
        <input
          id="code"
          name="code"
          type="password"
          autoComplete="off"
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="rounded-[var(--radius-sm)] border border-rule bg-paper px-3 py-2.5 font-mono text-sm outline-none transition-colors focus:border-accent"
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={isPending || code.trim().length === 0}
          className="mt-2 rounded-[var(--radius-sm)] bg-ink px-4 py-2.5 text-sm font-medium text-paper transition-[transform,opacity] hover:opacity-90 active:translate-y-px disabled:opacity-40"
        >
          {isPending ? "Sprawdzam…" : "Wejdź"}
        </button>
      </form>
    </section>
  );
}
