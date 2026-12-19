"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, X } from "lucide-react";
import { defaultPlan, type QueryPlan } from "@/lib/query/plan";
import type { Answer } from "@/lib/query/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AnswerCard } from "@/components/answer-card";
import { cn } from "@/lib/utils";

type Kind = "artist" | "track";
type Pick = { text: string; label?: string; sub?: string };

function EntityInput({ kind, value, onChange, placeholder }: { kind: Kind; value: Pick; onChange: (p: Pick) => void; placeholder: string }) {
  const [opts, setOpts] = useState<{ id: string; label: string; sub?: string }[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (value.label || value.text.trim().length < 2) return setOpts([]);
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/suggest?type=${kind}&q=${encodeURIComponent(value.text)}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then(setOpts)
        .catch(() => {});
    }, 150);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [value, kind]);
  return (
    <div className="relative flex-1">
      <input
        value={value.text}
        onChange={(e) => onChange({ text: e.target.value })}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder}
        className="h-10 w-full rounded-md border bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
      />
      {open && opts.length > 0 && (
        <Card className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden p-1 shadow-xl">
          {opts.map((o) => (
            <button
              key={o.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange({ text: o.sub ? `${o.label} — ${o.sub}` : o.label, label: o.label, sub: o.sub });
                setOpen(false);
              }}
              className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-muted"
            >
              {o.label}
              {o.sub && <span className="ml-1.5 text-xs text-muted-foreground">{o.sub}</span>}
            </button>
          ))}
        </Card>
      )}
    </div>
  );
}

const METRICS: { value: QueryPlan["metric"]; label: string; kinds: Kind[] }[] = [
  { value: "total_streams", label: "Total streams", kinds: ["artist", "track"] },
  { value: "daily_streams", label: "Daily streams", kinds: ["artist", "track"] },
  { value: "monthly_listeners", label: "Monthly listeners", kinds: ["artist"] },
];

export function CompareTool() {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>("artist");
  const [metric, setMetric] = useState<QueryPlan["metric"]>("total_streams");
  const [picks, setPicks] = useState<Pick[]>([{ text: "" }, { text: "" }]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const names = picks.map((p) => p.label ?? p.text.split(" — ")[0]).map((s) => s.trim()).filter(Boolean);

  async function run() {
    if (names.length < 2) return;
    setBusy(true);
    setError(null);
    const metricLabel = METRICS.find((m) => m.value === metric)!.label.toLowerCase();
    const question = `Compare the ${metricLabel} of ${names.join(" and ")}`;
    const plan = defaultPlan({
      intent: "compare",
      entityType: kind,
      metric,
      artists: kind === "artist" ? names : [],
      tracks: kind === "track" ? picks.filter((p) => p.text.trim()).map((p) => ({ title: p.label ?? p.text.split(" — ")[0], artist: p.sub?.split(/,| & /)[0] ?? null })) : [],
    });
    try {
      const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, plan }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setAnswer(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-md border p-0.5">
            {(["artist", "track"] as Kind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setKind(k);
                  setPicks([{ text: "" }, { text: "" }]);
                  if (k === "track" && metric === "monthly_listeners") setMetric("total_streams");
                }}
                className={cn("rounded px-3 py-1.5 text-sm", kind === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {k === "artist" ? "Artists" : "Songs"}
              </button>
            ))}
          </div>
          <select
            value={metric}
            onChange={(e) => setMetric(e.target.value as QueryPlan["metric"])}
            className="h-9 rounded-md border bg-card px-2 text-sm"
            aria-label="Metric"
          >
            {METRICS.filter((m) => m.kinds.includes(kind)).map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          {picks.map((p, i) => (
            <div key={i} className="flex items-center gap-2">
              <EntityInput
                kind={kind}
                value={p}
                onChange={(v) => setPicks((ps) => ps.map((x, j) => (j === i ? v : x)))}
                placeholder={kind === "artist" ? (i === 0 ? "e.g. Taylor Swift" : "e.g. Drake") : i === 0 ? "e.g. Blinding Lights" : "e.g. Shape of You"}
              />
              {picks.length > 2 && (
                <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => setPicks((ps) => ps.filter((_, j) => j !== i))}>
                  <X />
                </Button>
              )}
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          {picks.length < 5 && (
            <Button variant="outline" size="sm" onClick={() => setPicks((ps) => [...ps, { text: "" }])}>
              <Plus /> Add
            </Button>
          )}
          <Button size="sm" onClick={run} disabled={busy || names.length < 2}>
            {busy && <Loader2 className="animate-spin" />} Compare
          </Button>
        </div>
      </Card>
      {error && <p className="text-sm text-negative">{error}</p>}
      {answer && <AnswerCard answer={answer} onAsk={(q) => router.push(`/?q=${encodeURIComponent(q)}`)} />}
    </div>
  );
}
