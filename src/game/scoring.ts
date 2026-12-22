import type { EntryResult, PlayerResult, Question, Resolution, Submission } from "./types";

/** Points by finishing place in rank-scored rounds; ties share the better place. */
export const RANK_POINTS = [100, 75, 55, 40, 30, 20, 15, 10];
export const EXACT_BONUS = 25;
/** Year rounds: points by years off (accuracy scoring). */
export const YEAR_POINTS = [100, 60, 30, 10];

/**
 * Reads "2.1B", "850m", "1.5 billion", "2,100,000,000", "45k", "2019".
 * Returns null for anything that isn't a positive number.
 */
export function parseAmount(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/[, _]/g, "").replace(/streams?|listeners?|songs?$/g, "");
  const m = s.match(/^(\d+(?:\.\d+)?|\.\d+)(k|thousand|m|mil|mill|million|b|bil|bn|billion)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? "";
  const mult = unit.startsWith("b") ? 1e9 : unit.startsWith("m") ? 1e6 : unit === "k" || unit === "thousand" ? 1e3 : 1;
  const v = n * mult;
  return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
}

/** "2.1B", "850M", "45.2K", "2019" for prompts and results. */
export function fmtAmount(n: number, unit?: string): string {
  if (unit === "year") return String(Math.round(n));
  const abs = Math.abs(n);
  const trim = (x: string) => x.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
  if (abs >= 1e9) return `${trim((n / 1e9).toFixed(abs >= 1e10 ? 1 : 2))}B`;
  if (abs >= 1e6) return `${trim((n / 1e6).toFixed(abs >= 1e8 ? 0 : abs >= 1e7 ? 1 : 2))}M`;
  if (abs >= 1e4) return `${trim((n / 1e3).toFixed(0))}K`;
  return Math.round(n).toLocaleString("en-US");
}

/** Whether a round needs the website to look up what players named. */
export const needsLookup = (q: Question) => q.kind === "song" || q.kind === "artist";

/** Distance used for ranking. Big numbers compare by ratio, so 10% off counts the same at any size. */
function distance(q: Question, value: number, target: number): number {
  if (q.unit === "year" || q.kind === "song" || q.kind === "artist") return Math.abs(value - target);
  return Math.abs(Math.log(Math.max(value, 1) / Math.max(target, 1)));
}

function sideOk(q: Question, value: number, target: number): boolean {
  if (q.mode === "under") return value <= target;
  if (q.mode === "over") return value >= target;
  return true;
}

/**
 * Scores one round. `resolutions` is the website's lookup for song/artist
 * rounds (null if the lookup failed, so nothing can be checked).
 */
export function scoreRound(
  q: Question,
  submissions: Record<string, Submission>,
  resolutions: Resolution[] | null,
  playerIds: string[],
): PlayerResult[] {
  const target = q.kind === "song" || q.kind === "artist" ? q.target : q.answer;

  const judged = new Map((resolutions ?? []).map((r) => [`${r.playerId}:${r.entry}`, r]));

  /** Checks one named song/artist against the target. */
  const checkEntry = (playerId: string, i: number, text: string): EntryResult => {
    const e: EntryResult = { text, label: null, value: null, off: null, valid: false };
    if (target == null) return { ...e, problem: "This round couldn't be scored" };
    if (!resolutions) return { ...e, problem: "Answers couldn't be checked this round" };
    const r = judged.get(`${playerId}:${i}`);
    if (!r?.found) return { ...e, problem: r?.problem ?? "Not found in kworb's lists" };
    e.label = r.label ?? null;
    e.sub = r.sub;
    e.value = r.value ?? null;
    if (r.problem) return { ...e, problem: r.problem };
    if (r.value == null) return { ...e, problem: "No number for it" };
    e.off = distance(q, r.value, target);
    if (!sideOk(q, r.value, target)) return { ...e, problem: q.mode === "under" ? "Went over" : "Came in under" };
    return { ...e, valid: true };
  };

  const results: PlayerResult[] = playerIds.map((playerId) => {
    const sub = submissions[playerId];
    const base: PlayerResult = { playerId, text: sub?.text ?? "", label: null, value: null, off: null, valid: false, rank: null, points: 0, exact: false };

    if (needsLookup(q)) {
      const list = sub?.entries ?? (sub?.text.trim() ? [{ text: sub.text, pickId: sub.pickId }] : []);
      if (!list.length) return { ...base, problem: "No answer" };
      // Best first: valid ones by distance, then near misses (wrong side) by distance, then the rest.
      const order = (e: EntryResult) => (e.valid ? 0 : e.off != null ? 1 : 2);
      const entries = list
        .map((x, i) => checkEntry(playerId, i, x.text))
        .sort((a, b) => order(a) - order(b) || (a.off ?? Infinity) - (b.off ?? Infinity));
      const best = entries[0];
      const exact = best.valid && best.off != null && best.off < 1e-9;
      return { ...base, entries, text: best.text, label: best.label, sub: best.sub, value: best.value, off: best.off, valid: best.valid, problem: best.problem, exact };
    }

    if (!sub || !sub.text.trim()) return { ...base, problem: "No answer" };
    if (target == null) return { ...base, problem: "This round couldn't be scored" };
    const value = sub.value ?? parseAmount(sub.text) ?? undefined;
    base.value = value ?? null;
    base.label = value != null ? fmtAmount(value, q.unit) : null;
    if (value == null) return { ...base, problem: "Not a number" };
    const off = distance(q, value, target);
    const exact = q.unit === "year" || q.unit === "songs" ? value === target : off < 1e-9;
    if (!sideOk(q, value, target)) {
      return { ...base, off, problem: q.mode === "under" ? "Went over" : "Came in under" };
    }
    return { ...base, off, valid: true, exact };
  });

  if (q.scoring === "accuracy") {
    for (const r of results) {
      if (!r.valid || r.off == null) continue;
      r.points = YEAR_POINTS[Math.round(r.off)] ?? 0;
    }
  } else {
    const valid = results.filter((r) => r.valid).sort((a, b) => a.off! - b.off!);
    let place = 0;
    valid.forEach((r, i) => {
      if (i > 0 && r.off! > valid[i - 1].off! + 1e-9) place = i;
      r.rank = place + 1;
      r.points = RANK_POINTS[place] ?? RANK_POINTS[RANK_POINTS.length - 1];
      if (r.exact) r.points += EXACT_BONUS;
    });
  }
  // Ranks for display in accuracy rounds too.
  if (q.scoring === "accuracy") {
    const valid = results.filter((r) => r.valid).sort((a, b) => a.off! - b.off!);
    let place = 0;
    valid.forEach((r, i) => {
      if (i > 0 && r.off! > valid[i - 1].off! + 1e-9) place = i;
      r.rank = place + 1;
    });
  }
  return results.sort((a, b) => b.points - a.points || (a.off ?? Infinity) - (b.off ?? Infinity));
}
