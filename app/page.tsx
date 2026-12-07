import { cookies } from "next/headers";
import Link from "next/link";
import { readSessionValue, isTokenActive } from "@/lib/auth";
import { APP_TITLE, env } from "@/lib/config";
import { sessionCookieName } from "@/lib/http";
import { currentStore } from "@/lib/pipeline";
import { Chat } from "@/components/chat";
import { LoginForm } from "@/components/login-form";

async function hasValidSession(): Promise<boolean> {
  const jar = await cookies();
  const tokenId = readSessionValue(jar.get(sessionCookieName())?.value, env().SESSION_SECRET);
  if (!tokenId) return false;
  const token = await currentStore().findTokenById(tokenId);
  return token !== null && isTokenActive(token, "chat");
}

export default async function Home() {
  const signedIn = await hasValidSession();

  return (
    <div className="mx-auto grid min-h-dvh max-w-6xl grid-cols-1 gap-10 px-5 py-8 md:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] md:gap-14 md:px-10 md:py-12">
      <aside className="flex flex-col gap-8 md:sticky md:top-12 md:h-[calc(100dvh-6rem)]">
        <header>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-ink-soft">Agent AI · rekrutacja</p>
          <h1 className="mt-3 font-display text-4xl leading-[1.05] tracking-tight md:text-[2.75rem]">{APP_TITLE}</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-soft">
            Pytaj o doświadczenie, projekty, kompetencje i ograniczenia Kacpra. Agent odpowiada tylko na podstawie
            zatwierdzonego CV, a gdy czegoś tam nie ma, mówi o tym wprost.
          </p>
        </header>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-y border-rule py-4 text-sm">
          <dt className="text-ink-soft">Rola</dt>
          <dd>Full-stack · AI</dd>
          <dt className="text-ink-soft">Doświadczenie</dt>
          <dd>ok. 2 lata</dd>
          <dt className="text-ink-soft">Lokalizacja</dt>
          <dd>Szczecin, zdalnie</dd>
        </dl>

        <nav className="flex flex-col gap-2 text-sm" aria-label="Dokumentacja">
          <Link className="w-fit underline decoration-rule underline-offset-4 hover:decoration-accent" href="/docs">
            Dostęp programowy: REST, MCP, A2A →
          </Link>
        </nav>

        <p className="mt-auto text-xs leading-relaxed text-ink-soft">
          To agent AI, nie Kacper. Może się mylić; źródłem prawdy jest Kacper (kacpermargol@gmail.com). Rozmowy są
          zapisywane do 30 dni wyłącznie na potrzeby oceny i bezpieczeństwa.
        </p>
      </aside>

      <main className="min-w-0">{signedIn ? <Chat /> : <LoginForm />}</main>
    </div>
  );
}
