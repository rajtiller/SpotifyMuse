"use client";

import { useEffect, useRef, useState } from "react";
import { fmtAmount, parseAmount } from "@/game/scoring";
import type { PublicQuestion } from "@/game/view";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Suggestion {
  id: string;
  label: string;
  sub?: string;
}

/**
 * Free-response answer box. Songs and artists get suggestions (names only, never
 * numbers); numbers and years show how they were read.
 */
export function GuessInput({
  question,
  initial,
  disabled,
  listing = false,
  onSubmit,
}: {
  question: PublicQuestion;
  initial: { text: string; pickId?: string } | null;
  disabled: boolean;
  /** Each answer is added to a list, and the box clears for the next one. */
  listing?: boolean;
  onSubmit: (text: string, pickId?: string) => void;
}) {
  const [text, setText] = useState(listing ? "" : (initial?.text ?? ""));
  const [pickId, setPickId] = useState<string | undefined>(listing ? undefined : initial?.pickId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const named = question.kind === "song" || question.kind === "artist";
  const seq = useRef(0);

  useEffect(() => {
    setText(listing ? "" : (initial?.text ?? ""));
    setPickId(listing ? undefined : initial?.pickId);
    // Only when the question changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question.id]);

  useEffect(() => {
    if (!named || pickId || text.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const n = ++seq.current;
    const id = setTimeout(async () => {
      try {
        const res = await fetch(`/api/suggest?type=${question.kind === "song" ? "track" : "artist"}&q=${encodeURIComponent(text.trim())}`);
        const data: Suggestion[] = await res.json();
        if (n === seq.current) setSuggestions(data);
      } catch {
        /* suggestions are optional */
      }
    }, 150);
    return () => clearTimeout(id);
  }, [text, named, pickId, question.kind]);

  const parsed = named ? null : parseAmount(text);
  const submitted = !listing && initial?.text === text.trim() && (initial?.pickId ?? undefined) === pickId;

  /** Sends an answer; when listing, clears the box for the next one. */
  const send = (value: string, id?: string) => {
    onSubmit(value, id);
    if (listing) {
      setText("");
      setPickId(undefined);
      setSuggestions([]);
      setActive(-1);
      inputRef.current?.focus();
    }
  };

  const choose = (s: Suggestion) => {
    const value = s.sub ? `${s.label} by ${s.sub}` : s.label;
    setOpen(false);
    if (listing) return send(value, s.id);
    setText(value);
    setPickId(s.id);
    send(value, s.id);
  };

  return (
    <form
      className="relative flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (open && active >= 0 && suggestions[active]) return choose(suggestions[active]);
        if (!text.trim()) return;
        if (!listing) setOpen(false);
        send(text.trim(), pickId);
      }}
    >
      <div className="flex gap-2">
        <input
          ref={inputRef}
          autoFocus
          value={text}
          disabled={disabled}
          maxLength={100}
          inputMode={named ? "text" : question.unit === "year" ? "numeric" : "text"}
          autoComplete="off"
          aria-label="Your answer"
          placeholder={
            question.kind === "song" ? "Type a song…" : question.kind === "artist" ? "Type an artist…" : question.unit === "year" ? "e.g. 2019" : "e.g. 1.5B or 850M"
          }
          onChange={(e) => {
            setText(e.target.value);
            setPickId(undefined);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!open || !suggestions.length) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, suggestions.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, -1));
            } else if (e.key === "Escape") setOpen(false);
          }}
          className="h-12 w-full min-w-0 rounded-md border bg-background px-3 text-lg outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        />
        <Button type="submit" size="lg" className="h-12" disabled={disabled || !text.trim() || submitted || (!named && parsed == null)}>
          {listing ? "Add" : submitted ? "Locked in" : initial ? "Change" : "Lock in"}
        </Button>
      </div>
      {open && suggestions.length > 0 && (
        <ul role="listbox" className="absolute top-13 z-20 w-full overflow-hidden rounded-md border bg-card shadow-lg">
          {suggestions.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(s)}
                className={cn("flex w-full items-baseline gap-2 px-3 py-2 text-left hover:bg-muted", i === active && "bg-muted")}
              >
                <span className="font-medium">{s.label}</span>
                {s.sub && <span className="truncate text-sm text-muted-foreground">{s.sub}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="min-h-5 text-sm text-muted-foreground">
        {named
          ? listing
            ? "Press Enter or pick a suggestion to add it, then keep going."
            : pickId
              ? "Picked from the list."
              : "Pick from the list, or type “Song by Artist”."
          : text.trim()
            ? parsed == null
              ? question.unit === "year"
                ? "Enter a year, like 2019."
                : "Use a number like 1.5B, 850M or 2,100,000."
              : `Reads as ${question.unit === "year" ? parsed : `${parsed.toLocaleString("en-US")} (${fmtAmount(parsed)})`}`
            : ""}
        {!listing && initial && !submitted && text.trim() && " · Not locked in yet."}
      </p>
    </form>
  );
}
