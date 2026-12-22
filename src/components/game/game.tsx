"use client";

import { Check, Clock, Copy, Crown, Link as LinkIcon, Loader2, LogOut, Share2, Sparkles, Trophy, X } from "lucide-react";
import { useEffect, useState } from "react";
import { fmtAmount } from "@/game/scoring";
import { POOL_OPTIONS, QUESTION_KINDS, ROUND_OPTIONS, SECONDS_OPTIONS, type GameAction, type PlayerResult, type Question, type QuestionKind } from "@/game/types";
import type { PlayerView } from "@/game/view";
import { RichText } from "@/components/rich-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { fmtDate, fmtInt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { GuessInput } from "./guess-input";

type Dispatch = (action: GameAction) => void;

interface Props {
  view: PlayerView;
  dispatch: Dispatch;
  now: number;
  error: string | null;
  banner: string | null;
  inviteUrl: string;
  onQuit: () => void;
}

/** Ready-to-paste invite, e.g. "Join my Closest Wins room ABC: https://…/play/ABC". */
export const inviteMessage = (code: string, url: string) => `Join my Closest Wins room ${code} (a Spotify numbers party game): ${url}`;

const KIND_LABEL: Record<QuestionKind, string> = { song: "Name a song", artist: "Name an artist", number: "Guess the number", year: "Guess the year" };

export function Game({ view, dispatch, now, error, banner, inviteUrl, onQuit }: Props) {
  const me = view.viewerId;
  const act = (a: Record<string, unknown> & { type: GameAction["type"] }) => dispatch({ ...a, playerId: me, now: Date.now() } as GameAction);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <TopBar view={view} now={now} inviteUrl={inviteUrl} onQuit={onQuit} />
      {banner && <p className="mb-4 rounded-md bg-muted px-3 py-2 text-sm">{banner}</p>}
      {error && (
        <p role="alert" className="mb-4 rounded-md bg-negative/10 px-3 py-2 text-sm text-negative">
          {error}
        </p>
      )}
      <div className="grid gap-6 md:grid-cols-[1fr_260px]">
        <section className="min-w-0">
          {view.phase === "lobby" && <Lobby view={view} act={act} inviteUrl={inviteUrl} />}
          {view.phase === "loading" && <Waiting text="Picking questions from the latest kworb data…" />}
          {view.phase === "answering" && <Answering view={view} act={act} now={now} />}
          {view.phase === "judging" && <Waiting text="Looking up everyone's answers…" />}
          {view.phase === "reveal" && <Reveal view={view} act={act} />}
          {view.phase === "over" && <GameOver view={view} act={act} />}
        </section>
        <Scoreboard view={view} act={act} />
      </div>
    </div>
  );
}

function TopBar({ view, now, inviteUrl, onQuit }: { view: PlayerView; now: number; inviteUrl: string; onQuit: () => void }) {
  const [copied, setCopied] = useState(false);
  const left = view.phaseEndsAt ? Math.max(0, Math.ceil((view.phaseEndsAt - now) / 1000)) : null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3">
      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground">Room</span>
        <span className="rounded-md border bg-card px-2.5 py-1 font-mono text-lg font-semibold tracking-[0.3em]">{view.roomCode}</span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            void navigator.clipboard?.writeText(inviteMessage(view.roomCode, inviteUrl));
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check /> : <Copy />} {copied ? "Invite copied" : "Copy invite"}
        </Button>
      </div>
      <div className="ml-auto flex items-center gap-3">
        {view.roundCount > 0 && view.phase !== "lobby" && view.phase !== "over" && (
          <span className="text-sm text-muted-foreground">
            Round {view.roundIndex + 1} of {view.roundCount}
          </span>
        )}
        {left != null && (
          <span className={cn("flex items-center gap-1 rounded-md px-2 py-1 font-mono text-lg tabular-nums", left <= 10 ? "bg-negative/10 text-negative" : "bg-muted")}>
            <Clock className="size-4" /> {left}s
          </span>
        )}
        <Button variant="ghost" size="sm" onClick={onQuit}>
          <LogOut /> Leave
        </Button>
      </div>
    </div>
  );
}

function Scoreboard({ view, act }: { view: PlayerView; act: (a: { type: GameAction["type"]; [k: string]: unknown }) => void }) {
  const players = [...view.players].sort((a, b) => (view.phase === "lobby" ? a.joinedAt - b.joinedAt : b.score - a.score));
  const showAnswered = view.phase === "answering";
  return (
    <Card className="h-fit p-4">
      <h2 className="mb-3 text-sm font-medium text-muted-foreground">
        Players · {view.players.filter((p) => p.isConnected).length}
      </h2>
      <ul className="flex flex-col gap-1.5">
        {players.map((p) => (
          <li key={p.id} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5", p.id === view.viewerId && "bg-accent", !p.isConnected && "opacity-50")}>
            {p.id === view.hostId && <Crown className="size-3.5 text-chart-3" aria-label="Host" />}
            <span className="min-w-0 flex-1 truncate">
              {p.name}
              {p.id === view.viewerId && <span className="text-muted-foreground"> (you)</span>}
              {!p.isConnected && <span className="text-xs text-muted-foreground"> · away</span>}
            </span>
            {showAnswered &&
              (view.listing ? (
                <span className={cn("flex items-center gap-1 text-xs", p.done ? "text-positive" : "text-muted-foreground")}>
                  {p.count} listed{p.done && <Check className="size-3.5" aria-label="Done" />}
                </span>
              ) : p.answered ? (
                <Check className="size-4 text-positive" aria-label="Answered" />
              ) : (
                <span className="text-xs text-muted-foreground">thinking…</span>
              ))}
            {view.phase !== "lobby" && <span className="font-mono tabular-nums">{p.score}</span>}
            {view.phase === "lobby" && view.isHost && p.id !== view.viewerId && (
              <button aria-label={`Remove ${p.name}`} className="text-muted-foreground hover:text-negative" onClick={() => act({ type: "REMOVE_PLAYER", targetId: p.id })}>
                <X className="size-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

type Act = (a: { type: GameAction["type"]; [k: string]: unknown }) => void;

function InvitePanel({ code, url, alone }: { code: string; url: string; alone: boolean }) {
  const [copied, setCopied] = useState<"invite" | "link" | null>(null);
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(typeof navigator !== "undefined" && "share" in navigator), []);
  const copy = (what: "invite" | "link") => {
    void navigator.clipboard?.writeText(what === "invite" ? inviteMessage(code, url) : url);
    setCopied(what);
    setTimeout(() => setCopied(null), 1600);
  };
  return (
    <div className="flex flex-col items-center gap-4 rounded-lg border border-primary/40 bg-primary/5 p-5 text-center sm:flex-row sm:text-left">
      <div className="flex flex-col items-center sm:items-start">
        <span className="text-xs tracking-widest text-muted-foreground uppercase">Room code</span>
        <span className="font-mono text-5xl font-bold tracking-[0.25em] text-primary">{code}</span>
      </div>
      <div className="flex flex-1 flex-col gap-2 sm:items-end">
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="lg" onClick={() => copy("invite")}>
            {copied === "invite" ? <Check /> : <Copy />} {copied === "invite" ? "Invite copied" : "Copy invite"}
          </Button>
          {canShare ? (
            <Button size="lg" variant="outline" onClick={() => void navigator.share({ title: "Closest Wins", text: inviteMessage(code, url) }).catch(() => {})}>
              <Share2 /> Share
            </Button>
          ) : (
            <Button size="lg" variant="outline" onClick={() => copy("link")}>
              {copied === "link" ? <Check /> : <LinkIcon />} {copied === "link" ? "Link copied" : "Copy link"}
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {alone ? "Friends join at spotify-muse.netlify.app/play with the code, or straight from the link. Playing alone works too." : "Friends can join with the code or the link, even mid-game."}
        </p>
      </div>
    </div>
  );
}

function Lobby({ view, act, inviteUrl }: { view: PlayerView; act: Act; inviteUrl: string }) {
  const s = view.settings;
  const host = view.players.find((p) => p.id === view.hostId);
  const toggleKind = (k: QuestionKind) => act({ type: "UPDATE_SETTINGS", settings: {}, toggleKind: k });
  const alone = view.players.filter((p) => p.isConnected).length <= 1;
  return (
    <Card className="flex flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Lobby</h1>
        <p className="mt-1 text-muted-foreground">
          Free-response questions about real Spotify numbers. The closer you are, the more points you get.
        </p>
      </div>
      {inviteUrl && <InvitePanel code={view.roomCode} url={inviteUrl} alone={alone} />}
      {view.notice && <p className="rounded-md bg-negative/10 px-3 py-2 text-sm text-negative">{view.notice}</p>}

      <Setting label="Rounds">
        {ROUND_OPTIONS.map((n) => (
          <Choice key={n} on={s.rounds === n} disabled={!view.isHost} onClick={() => act({ type: "UPDATE_SETTINGS", settings: { rounds: n } })}>
            {n}
          </Choice>
        ))}
      </Setting>
      <Setting label="Time to answer">
        {SECONDS_OPTIONS.map((n) => (
          <Choice key={n} on={s.seconds === n} disabled={!view.isHost} onClick={() => act({ type: "UPDATE_SETTINGS", settings: { seconds: n } })}>
            {n}s
          </Choice>
        ))}
      </Setting>
      <Setting label="Song pool">
        {POOL_OPTIONS.map((o) => (
          <Choice key={o.pool} on={(s.pool ?? "all") === o.pool} disabled={!view.isHost} onClick={() => act({ type: "UPDATE_SETTINGS", settings: { pool: o.pool } })}>
            {o.label}
          </Choice>
        ))}
      </Setting>
      <p className="-mt-4 text-sm text-muted-foreground">
        {POOL_OPTIONS.find((o) => o.pool === (s.pool ?? "all"))!.detail}.
        {(s.pool ?? "all") !== "all" && " Every question uses only these songs, and named songs must come from them. Artists need a song in the pool."}
      </p>
      <Setting label="Song and artist rounds">
        <Choice on={s.listMode} disabled={!view.isHost} onClick={() => act({ type: "UPDATE_SETTINGS", settings: { listMode: true } })}>
          List as many as you can
        </Choice>
        <Choice on={!s.listMode} disabled={!view.isHost} onClick={() => act({ type: "UPDATE_SETTINGS", settings: { listMode: false } })}>
          One answer each
        </Choice>
      </Setting>
      {s.listMode && (
        <p className="-mt-4 text-sm text-muted-foreground">Name songs or artists until time runs out. Only your best one is scored.</p>
      )}
      <div>
        <p className="mb-2 text-sm font-medium">Questions</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {QUESTION_KINDS.map((k) => {
            const on = s.kinds.includes(k.kind);
            return (
              <button
                key={k.kind}
                disabled={!view.isHost}
                onClick={() => toggleKind(k.kind)}
                aria-pressed={on}
                className={cn(
                  "flex flex-col items-start rounded-md border p-3 text-left transition-colors disabled:cursor-default",
                  on ? "border-primary bg-primary/10" : "opacity-60 hover:opacity-100",
                )}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  {on && <Check className="size-4 text-primary" />}
                  {k.label}
                </span>
                <span className="text-sm text-muted-foreground">{k.example}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t pt-5">
        {view.isHost ? (
          <Button size="lg" onClick={() => act({ type: "START_GAME" })}>
            {alone ? "Start solo game" : "Start game"}
          </Button>
        ) : (
          <p className="text-muted-foreground">Waiting for {host?.name ?? "the host"} to start…</p>
        )}
      </div>
    </Card>
  );
}

function Setting({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium">{label}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function Choice({ on, disabled, onClick, children }: { on: boolean; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "min-w-12 rounded-md border px-3 py-1.5 font-medium tabular-nums transition-colors disabled:cursor-default",
        on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted disabled:hover:bg-card",
      )}
    >
      {children}
    </button>
  );
}

function Waiting({ text }: { text: string }) {
  return (
    <Card className="flex items-center gap-3 p-8 text-muted-foreground">
      <Loader2 className="size-5 animate-spin" /> {text}
    </Card>
  );
}

function QuestionHeader({ q }: { q: Pick<Question, "kind" | "prompt" | "rule" | "asOf"> }) {
  return (
    <div className="flex flex-col gap-3">
      <Badge className="w-fit">{KIND_LABEL[q.kind]}</Badge>
      <h1 className="text-2xl leading-snug font-semibold tracking-tight sm:text-3xl">
        <RichText text={q.prompt} />
      </h1>
      <p className="text-sm text-muted-foreground">
        {q.rule} Numbers from kworb.net, {fmtDate(q.asOf)}.
      </p>
    </div>
  );
}

function Answering({ view, act, now }: { view: PlayerView; act: Act; now: number }) {
  const q = view.question!;
  const active = view.players.filter((p) => p.isConnected);
  const answered = active.filter((p) => (view.listing ? p.done : p.answered)).length;
  const timeUp = view.phaseEndsAt != null && now >= view.phaseEndsAt;
  const mine = view.mySubmission;
  return (
    <Card className="flex flex-col gap-6 p-6">
      <QuestionHeader q={q} />
      {view.listing && (
        <p className="-mt-3 rounded-md bg-primary/10 px-3 py-2 text-sm">
          <span className="font-medium">List as many as you can.</span> Only your best answer is scored, so more answers means more chances.
        </p>
      )}
      {view.isPlayer ? (
        <>
          <GuessInput
            question={q}
            initial={mine}
            listing={view.listing}
            disabled={timeUp || (view.listing && !!mine?.done)}
            onSubmit={(text, pickId) => act({ type: "SUBMIT", text, pickId })}
          />
          {view.listing && (
            <div className="flex flex-col gap-3">
              {mine?.entries.length ? (
                <ol className="flex flex-wrap gap-2">
                  {mine.entries.map((e, i) => (
                    <li key={`${i}-${e.text}`} className="flex items-center gap-1 rounded-full border bg-muted py-1 pr-1.5 pl-3 text-sm">
                      <span className="max-w-64 truncate">{e.text}</span>
                      {!timeUp && !mine.done && (
                        <button aria-label={`Remove ${e.text}`} className="rounded-full p-0.5 text-muted-foreground hover:text-negative" onClick={() => act({ type: "REMOVE_ENTRY", text: e.text })}>
                          <X className="size-3.5" />
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">Your list is empty.</p>
              )}
              <div className="flex items-center gap-3">
                <span className="text-sm text-muted-foreground">
                  {mine?.entries.length ?? 0} on your list
                </span>
                {mine && !timeUp && (
                  <Button variant={mine.done ? "outline" : "secondary"} size="sm" onClick={() => act({ type: "SET_DONE", done: !mine.done })}>
                    {mine.done ? "Keep adding" : "I'm done"}
                  </Button>
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        <p className="text-muted-foreground">You&apos;re watching this round.</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm text-muted-foreground">
        <span>
          {view.listing
            ? `${answered} of ${active.length} done. The round ends when everyone is done or time runs out.`
            : `${answered} of ${active.length} answered. You can change your answer until time runs out.`}
        </span>
        {view.isHost && (
          <Button variant="outline" size="sm" onClick={() => act({ type: "SKIP_PHASE" })}>
            End round now
          </Button>
        )}
      </div>
    </Card>
  );
}

function valueText(q: Question, v: number) {
  return q.unit === "year" ? String(v) : fmtInt(v);
}

function offText(q: Question, r: PlayerResult): string {
  if (r.value == null) return "";
  if (r.exact) return "Exact!";
  const target = q.kind === "song" || q.kind === "artist" ? q.target : q.answer;
  if (target == null) return "";
  const diff = r.value - target;
  if (q.unit === "year") return `${Math.abs(diff)} year${Math.abs(diff) === 1 ? "" : "s"} ${diff > 0 ? "late" : "early"}`;
  if (q.kind === "number") {
    const pct = target ? Math.abs(r.value / target - 1) * 100 : 0;
    return `${pct < 1 ? pct.toFixed(1) : Math.round(pct)}% ${diff > 0 ? "over" : "under"}`;
  }
  return `${fmtAmount(Math.abs(diff))} ${diff > 0 ? "over" : "under"}`;
}

function Reveal({ view, act }: { view: PlayerView; act: Act }) {
  const round = view.lastRound!;
  const last = view.roundIndex + 1 >= view.roundCount;
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-5 p-6">
        <QuestionHeader q={round.question} />
        <AnswerBox q={round.question} />
      </Card>
      <RoundCallout view={view} q={round.question} results={round.results} />
      <ResultsTable view={view} q={round.question} results={round.results} />
      <div className="flex items-center gap-3">
        {view.isHost ? (
          <Button size="lg" onClick={() => act({ type: "NEXT_ROUND" })}>
            {last ? "See final scores" : "Next round"}
          </Button>
        ) : (
          <p className="text-muted-foreground">Waiting for the host to continue…</p>
        )}
      </div>
    </div>
  );
}

/** "Raj was closest without going over: Levitating, 1.93B over." */
function RoundCallout({ view, q, results }: { view: PlayerView; q: Question; results: PlayerResult[] }) {
  const name = (id: string) => (id === view.viewerId ? "You" : (view.players.find((p) => p.id === id)?.name ?? "Someone"));
  const winners = results.filter((r) => r.rank === 1 && r.points > 0);
  if (!winners.length) {
    const answered = results.filter((r) => r.text);
    const why = !answered.length
      ? "Nobody answered."
      : answered.every((r) => r.problem === "Went over")
        ? "Everyone went over."
        : answered.every((r) => r.problem === "Came in under")
          ? "Everyone came in under."
          : "No answer counted.";
    return <p className="animate-fade-up rounded-md bg-muted px-4 py-3 text-center font-medium">{why} No points this round.</p>;
  }
  const w = winners[0];
  const rule = q.scoring === "accuracy" ? "closest" : q.mode === "under" ? "closest without going over" : q.mode === "over" ? "closest without going under" : "closest";
  const who = winners.map((x) => name(x.playerId)).join(" & ");
  const plural = winners.length > 1 || who === "You";
  return (
    <div className="animate-fade-up flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3">
      {w.exact ? <Sparkles className="size-6 shrink-0 text-chart-3" /> : <Trophy className="size-6 shrink-0 text-chart-3" />}
      <p className="min-w-0">
        <span className="font-semibold">{who}</span> {w.exact ? "hit it exactly" : `${plural ? "were" : "was"} ${rule}`}
        {w.label && (
          <>
            {" "}
            with <span className="font-semibold">{w.label}</span>
            {w.sub && <span className="text-muted-foreground"> by {w.sub}</span>}
          </>
        )}
        {!w.exact && w.value != null && <span className="text-muted-foreground"> ({offText(q, w)})</span>}
        <span className="font-semibold text-primary"> +{w.points}</span>
      </p>
    </div>
  );
}

function AnswerBox({ q }: { q: Question }) {
  if (q.kind === "number" || q.kind === "year") {
    return (
      <div className="rounded-md bg-primary/10 p-4">
        <p className="text-sm text-muted-foreground">Answer</p>
        <p className="text-3xl font-semibold tabular-nums text-primary">
          {q.answer != null ? valueText(q, q.answer) : "—"}
          {q.answer != null && q.unit !== "year" && q.unit !== "songs" && <span className="ml-2 text-lg text-muted-foreground">({fmtAmount(q.answer)})</span>}
        </p>
      </div>
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-md bg-muted p-4">
        <p className="text-sm text-muted-foreground">Target</p>
        <p className="text-3xl font-semibold tabular-nums">{q.target != null ? fmtAmount(q.target) : "—"}</p>
        <p className="text-sm text-muted-foreground">{q.unit}</p>
      </div>
      {q.best && (
        <div className="rounded-md bg-primary/10 p-4">
          <p className="text-sm text-muted-foreground">Best possible answer</p>
          <p className="text-lg font-semibold">
            {q.best.label}
            {q.best.sub && <span className="font-normal text-muted-foreground"> by {q.best.sub}</span>}
          </p>
          <p className="tabular-nums text-primary">{fmtInt(q.best.value)}</p>
        </div>
      )}
    </div>
  );
}

function ResultsTable({ view, q, results }: { view: PlayerView; q: Question; results: PlayerResult[] }) {
  const name = (id: string) => view.players.find((p) => p.id === id)?.name ?? "Someone";
  return (
    <Card className="overflow-hidden">
      <ul className="divide-y">
        {results.map((r, i) => (
          <li
            key={r.playerId}
            style={{ animationDelay: `${150 + i * 120}ms` }}
            className={cn("animate-fade-up flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3", r.playerId === view.viewerId && "bg-accent", r.rank === 1 && r.points > 0 && "border-l-4 border-l-primary")}
          >
            <span className="w-7 text-center font-mono text-sm text-muted-foreground">{r.rank ? `#${r.rank}` : "–"}</span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{name(r.playerId)}</p>
              <p className="truncate text-sm text-muted-foreground">
                {r.label ? (
                  <>
                    <span className="text-foreground">{r.label}</span>
                    {r.sub && ` by ${r.sub}`}
                    {r.value != null && (q.kind === "song" || q.kind === "artist") && <span className="tabular-nums"> · {fmtInt(r.value)}</span>}
                  </>
                ) : r.text ? (
                  <>“{r.text}”</>
                ) : null}
              </p>
            </div>
            <div className="text-right text-sm">
              {r.valid ? (
                <span className={cn(r.exact ? "font-semibold text-positive" : "text-muted-foreground")}>{offText(q, r)}</span>
              ) : (
                <span className="text-negative">
                  {r.problem}
                  {r.problem && r.off != null && r.value != null ? ` (${offText(q, r)})` : ""}
                </span>
              )}
            </div>
            <span className={cn("w-14 text-right font-mono text-lg font-semibold tabular-nums", r.points ? "text-primary" : "text-muted-foreground")}>
              +{r.points}
            </span>
            {r.entries && r.entries.length > 1 && <OtherEntries q={q} r={r} />}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The rest of a player's list, best first, under their scored answer. */
function OtherEntries({ q, r }: { q: Question; r: PlayerResult }) {
  const rest = r.entries!.slice(1);
  return (
    <details className="w-full pl-10 text-sm">
      <summary className="cursor-pointer text-muted-foreground select-none hover:text-foreground">
        {rest.length} more answer{rest.length === 1 ? "" : "s"}
      </summary>
      <ul className="mt-1.5 flex flex-col gap-1">
        {rest.map((e, i) => (
          <li key={i} className="flex gap-2">
            <span className="min-w-0 flex-1 truncate">
              {e.label ?? `“${e.text}”`}
              {e.sub && <span className="text-muted-foreground"> by {e.sub}</span>}
              {e.value != null && <span className="text-muted-foreground tabular-nums"> · {fmtInt(e.value)}</span>}
            </span>
            <span className={cn("shrink-0", e.valid ? "text-muted-foreground" : "text-negative")}>
              {e.valid ? offText(q, { ...r, value: e.value, exact: false }) : e.problem}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function GameOver({ view, act }: { view: PlayerView; act: Act }) {
  const ranked = [...view.players].sort((a, b) => b.score - a.score);
  const top = ranked[0]?.score ?? 0;
  const winners = ranked.filter((p) => p.score === top && top > 0);
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col items-center gap-2 p-8 text-center">
        <Trophy className="size-10 text-chart-3" />
        <h1 className="text-3xl font-semibold tracking-tight">
          {winners.length ? `${winners.map((w) => w.name).join(" & ")} win${winners.length === 1 ? "s" : ""}!` : "Game over"}
        </h1>
        <p className="text-muted-foreground">{top} points</p>
      </Card>
      <Card className="overflow-hidden">
        <ol className="divide-y">
          {ranked.map((p, i) => (
            <li key={p.id} className={cn("flex items-center gap-3 px-4 py-3", p.id === view.viewerId && "bg-accent")}>
              <span className="w-7 text-center font-mono text-muted-foreground">{i + 1}</span>
              <span className="flex-1 font-medium">{p.name}</span>
              <span className="font-mono text-lg font-semibold tabular-nums">{p.score}</span>
            </li>
          ))}
        </ol>
      </Card>
      {view.history.length > 0 && (
        <Card className="p-4">
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">Rounds</h2>
          <ol className="flex flex-col gap-2 text-sm">
            {view.history.map((h) => {
              const best = h.results.find((r) => r.points > 0 && r.rank === 1);
              const who = best ? view.players.find((p) => p.id === best.playerId)?.name : null;
              return (
                <li key={h.index} className="flex gap-2">
                  <span className="w-5 shrink-0 text-muted-foreground">{h.index + 1}.</span>
                  <span className="min-w-0 flex-1">
                    <RichText text={h.question.prompt} />
                    <span className="text-muted-foreground">
                      {" "}
                      {h.question.kind === "number" || h.question.kind === "year"
                        ? `Answer: ${h.question.answer != null ? valueText(h.question, h.question.answer) : "—"}.`
                        : h.question.best
                          ? `Best: ${h.question.best.label}${h.question.best.sub ? ` by ${h.question.best.sub}` : ""}.`
                          : ""}
                      {who ? ` Won by ${who}.` : ""}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </Card>
      )}
      {view.isHost ? (
        <div className="flex gap-3">
          <Button size="lg" onClick={() => act({ type: "START_GAME" })}>
            Play again
          </Button>
          <Button size="lg" variant="outline" onClick={() => act({ type: "BACK_TO_LOBBY" })}>
            Change settings
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground">The host can start another game.</p>
      )}
    </div>
  );
}
