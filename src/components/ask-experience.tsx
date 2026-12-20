"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUp, History, Loader2, RotateCcw, Search, X } from "lucide-react";
import type { Answer } from "@/lib/query/types";
import type { TurnContext } from "@/lib/query/plan";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AnswerCard } from "@/components/answer-card";

export const EXAMPLES = [
  "What is the most streamed song of all time on Spotify?",
  "Who has the highest daily streams right now?",
  "How many streams does Blinding Lights have and how many does it get per day?",
  "Which songs entered the global top 10 this week?",
  "Compare the total streams of Taylor Swift and Drake",
  "Top 10 songs by daily streams in the US yesterday",
  "What song has spent the most days on the global daily chart?",
  "Show me the biggest gainers in the last 7 days",
  "Artist with the most monthly listeners right now",
  "What are the oldest songs with over a billion streams?",
  "Most streamed songs from the 80s",
  "What are the most streamed albums?",
];

type Turn = { id: number; question: string; answer?: Answer; error?: string };

const HISTORY_KEY = "spotifymuse:recent";

function loadRecent(): string[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function AskExperience() {
  const router = useRouter();
  const params = useSearchParams();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const askedFromUrl = useRef<string | null>(null);

  useEffect(() => setRecent(loadRecent()), []);

  const ask = useCallback(
    async (question: string, opts: { fresh?: boolean } = {}) => {
      const q = question.trim();
      if (q.length < 2 || busy) return;
      const id = nextId.current++;
      const prior = opts.fresh ? [] : turns;
      const context: TurnContext[] = prior
        .filter((t) => t.answer && t.answer.status !== "error")
        .slice(-3)
        .map((t) => ({ question: t.question, plan: t.answer!.plan }));
      setTurns((ts) => [...(opts.fresh ? [] : ts), { id, question: q }]);
      setInput("");
      setBusy(true);
      setShowRecent(false);
      const updatedRecent = [q, ...loadRecent().filter((r) => r !== q)].slice(0, 15);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(updatedRecent));
      setRecent(updatedRecent);
      try {
        const res = await fetch("/api/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q, context }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
        setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, answer: data as Answer } : t)));
      } catch (e) {
        setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, error: (e as Error).message } : t)));
      } finally {
        setBusy(false);
      }
    },
    [busy, turns],
  );

  // Shareable links: /?q=...
  useEffect(() => {
    const q = params.get("q");
    if (q && askedFromUrl.current !== q) {
      askedFromUrl.current = q;
      void ask(q, { fresh: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  useEffect(() => {
    if (turns.length) bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [turns.length]);

  // Press "/" to focus the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "TEXTAREA" && document.activeElement?.tagName !== "INPUT") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const reset = () => {
    setTurns([]);
    router.replace("/");
    inputRef.current?.focus();
  };

  const empty = turns.length === 0;

  const inputBox = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void ask(input);
      }}
      className="relative"
    >
      <Card className="flex items-end gap-2 p-2 pl-4 shadow-lg ring-primary/30 transition-shadow focus-within:ring-2">
        <Search className="mb-2.5 size-5 shrink-0 text-muted-foreground" />
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onFocus={() => setShowRecent(true)}
          onBlur={() => setTimeout(() => setShowRecent(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(input);
            }
          }}
          rows={1}
          maxLength={400}
          placeholder={empty ? "Ask anything about Spotify streams…" : "Ask a follow-up, e.g. “what about the UK?”"}
          aria-label="Ask a question"
          className="max-h-40 min-h-10 flex-1 resize-none bg-transparent py-2 text-base outline-none placeholder:text-muted-foreground"
        />
        <Button type="submit" size="icon" disabled={busy || input.trim().length < 2} aria-label="Ask">
          {busy ? <Loader2 className="animate-spin" /> : <ArrowUp />}
        </Button>
      </Card>
      {showRecent && recent.length > 0 && !input && (
        <Card className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden p-1 shadow-xl">
          <div className="flex items-center justify-between px-3 py-1.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <History className="size-3.5" /> Recent questions
            </span>
            <button
              type="button"
              className="hover:text-foreground"
              onMouseDown={(e) => {
                e.preventDefault();
                localStorage.removeItem(HISTORY_KEY);
                setRecent([]);
              }}
            >
              Clear
            </button>
          </div>
          {recent.slice(0, 6).map((r) => (
            <button
              key={r}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                void ask(r);
              }}
              className="block w-full truncate rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
            >
              {r}
            </button>
          ))}
        </Card>
      )}
    </form>
  );

  if (empty) {
    return (
      <div className="hero-glow -mt-16 pt-16">
        <section className="mx-auto flex max-w-3xl flex-col items-center px-4 pb-16 pt-14 text-center sm:pt-24">
          <span className="mb-5 rounded-full border bg-card/60 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur">
            Spotify stats, answered in plain English
          </span>
          <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
            Ask <span className="text-primary">SpotifyMuse</span>
          </h1>
          <p className="mt-4 max-w-xl text-balance text-muted-foreground sm:text-lg">
            Streams, charts and monthly listeners — with every number sourced from kworb.net.
          </p>
          <div className="mt-8 w-full text-left">{inputBox}</div>
          <div className="mt-8 w-full">
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Try asking</p>
            <div className="flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => void ask(e)}
                  className="rounded-full border bg-card px-3.5 py-1.5 text-sm text-foreground/80 shadow-sm transition-colors hover:border-primary/50 hover:text-primary"
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pb-40 pt-6">
      <div className="mb-4 flex justify-end">
        <Button variant="ghost" size="sm" onClick={reset}>
          <RotateCcw /> New conversation
        </Button>
      </div>
      <div className="space-y-8">
        {turns.map((t, i) => (
          <div key={t.id} ref={i === turns.length - 1 ? bottomRef : undefined} className="scroll-mt-20 space-y-3">
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-primary-foreground shadow-sm">{t.question}</div>
            </div>
            {t.answer ? (
              <AnswerCard answer={t.answer} onAsk={(q) => void ask(q)} />
            ) : t.error ? (
              <Card className="flex items-center justify-between gap-3 border-negative/40 p-4 text-sm">
                <span className="flex items-center gap-2 text-negative">
                  <X className="size-4" /> {t.error}
                </span>
                <Button variant="outline" size="sm" onClick={() => void ask(t.question)}>
                  Retry
                </Button>
              </Card>
            ) : (
              <Card className="space-y-4 p-6" aria-busy="true" aria-label="Loading answer">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin text-primary" /> Looking it up…
                </div>
                <Skeleton className="h-5 w-11/12" />
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-40 w-full" />
              </Card>
            )}
          </div>
        ))}
      </div>
      <div className="fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-background via-background/95 to-transparent px-4 pb-5 pt-10">
        <div className="mx-auto max-w-4xl">{inputBox}</div>
      </div>
    </div>
  );
}
