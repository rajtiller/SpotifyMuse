/**
 * Builds game questions from kworb data. Every target, answer and "best
 * possible" pick comes from the latest stored numbers.
 */
import { fmtDate } from "@/lib/format";
import { fmtAmount } from "@/game/scoring";
import type { Question, QuestionKind, SongPool, TargetMode, Unit } from "@/game/types";
import { getPool, type Pool, type PoolArtist, type PoolTrack } from "./pool";

type Rng = () => number;
const pick = <T,>(arr: T[], rng: Rng): T => arr[Math.floor(rng() * arr.length)];
const chance = (p: number, rng: Rng) => rng() < p;

/** A round number near v: 2 significant figures, often 1 (2B, 850M, 1.4B, 45M). */
export function niceNumber(v: number, rng: Rng = Math.random): number {
  const mag = 10 ** Math.floor(Math.log10(v));
  const sig = chance(0.45, rng) ? 1 : v / mag >= 5 ? 1 : 2; // 5.5B → 5.5B is fine, 7.3B → 7B
  const step = sig === 1 ? mag / (v / mag < 3 ? 2 : 1) : mag / 10;
  return Math.max(step, Math.round(v / step) * step);
}

function modeFor(rng: Rng): TargetMode {
  const r = rng();
  return r < 0.5 ? "closest" : r < 0.78 ? "under" : "over";
}

const RULES: Record<TargetMode, string> = {
  closest: "Closest wins, over or under.",
  under: "Closest without going over wins. Over scores nothing.",
  over: "Closest without going under wins. Under scores nothing.",
};
const MODE_SUFFIX: Record<TargetMode, string> = { closest: "", under: ", **without going over**", over: ", **without going under**" };
const RANK_NOTE = " Points by place: 100, 75, 55, 40…";

const sideOk = (mode: TargetMode, v: number, t: number) => (mode === "under" ? v <= t : mode === "over" ? v >= t : true);

function bestOf<T>(items: T[], value: (x: T) => number | null, target: number, mode: TargetMode): T | null {
  let best: T | null = null;
  let bestOff = Infinity;
  for (const x of items) {
    const v = value(x);
    if (v == null || !sideOk(mode, v, target)) continue;
    const off = Math.abs(v - target);
    if (off < bestOff) {
      best = x;
      bestOff = off;
    }
  }
  return best;
}

interface Ctx {
  pool: Pool;
  rng: Rng;
  used: Set<string>;
  n: number;
  /** The game's song pool, sorted by all-time streams. */
  songs: PoolTrack[];
  /** Artists questions may use (all, or only those with a current hit). */
  artists: PoolArtist[];
  /** What named songs must meet because of the pool, and how prompts say it. */
  poolConstraint: NonNullable<Question["constraint"]> | null;
  poolPhrase: string;
  artistPhrase: string;
  artistRule: string;
  /** "songs released in the 2010s", "of today's top 200 songs", or "songs". */
  poolNoun: string;
  songPool: SongPool;
}

/** Builds the song and artist lists a game draws on. */
function poolContext(pool: Pool, songPool: SongPool) {
  const era = songPool === "2010s" ? { yearFrom: 2010, yearTo: 2019 } : songPool === "2020s" ? { yearFrom: 2020, yearTo: 9999 } : null;
  const songs = era
    ? pool.tracks.filter((t) => t.year != null && t.year >= era.yearFrom && t.year <= era.yearTo)
    : songPool === "hits"
      ? pool.tracks.filter((t) => pool.hits.has(t.id))
      : pool.tracks;
  // Era and hits games use artists with at least one song in the pool.
  const inPool = new Set(songs.flatMap((t) => t.artistIds));
  return {
    songs,
    artists: songPool === "all" ? pool.artists : pool.artists.filter((a) => inPool.has(a.id)),
    poolConstraint: era ? era : songPool === "hits" ? { hits: true } : null,
    poolPhrase: era ? ` from the **${songPool}**` : songPool === "hits" ? " from today's **top 200**" : "",
    artistPhrase: era ? ` from the **${songPool}**` : songPool === "hits" ? " in today's **top 200**" : "",
    artistRule: era ? ` Any artist with a ${songPool} song on kworb counts.` : songPool === "hits" ? " The artist needs a song in today's top 200." : "",
    poolNoun: era ? `songs released in the ${songPool}` : songPool === "hits" ? "of today's top 200 songs" : "songs",
  };
}

function id(ctx: Ctx) {
  return `q${ctx.n++}-${Math.floor(ctx.rng() * 1e9).toString(36)}`;
}

// --- Name a song -------------------------------------------------------------------

function songQuestion(ctx: Ctx): Question | null {
  const { pool, rng } = ctx;
  const daily = chance(ctx.songPool === "hits" ? 0.35 : 0.2, rng) && ctx.songs.some((t) => t.daily);
  const unit: Unit = daily ? "daily streams" : "streams";
  const val = (t: PoolTrack) => (daily ? t.daily : t.total);

  let candidates = ctx.songs;
  let constraint: Question["constraint"] = ctx.poolConstraint ? { ...ctx.poolConstraint } : null;
  let phrase = ctx.poolPhrase;
  const minSongs = ctx.songPool === "all" ? 12 : ctx.songPool === "hits" ? 3 : 6;
  const r = rng();
  if (r < 0.3) {
    // An artist with plenty of songs in the pool to choose from.
    const counts = new Map<string, number>();
    for (const t of ctx.songs) for (const a of t.artistIds) counts.set(a, (counts.get(a) ?? 0) + 1);
    const big = pool.artists.filter((a) => (counts.get(a.id) ?? 0) >= minSongs && !ctx.used.has(a.id));
    if (big.length) {
      const artist = pick(big.sort((x, y) => (y.listeners ?? 0) - (x.listeners ?? 0)).slice(0, 80), rng);
      ctx.used.add(artist.id);
      candidates = ctx.songs.filter((t) => t.artistIds.includes(artist.id));
      constraint = { ...constraint, artistId: artist.id, artistName: artist.name };
      phrase = ` by **${artist.name}**${ctx.poolPhrase}`;
    }
  } else if (r < 0.45 && ctx.songPool !== "hits") {
    const years = [...new Set(ctx.songs.map((t) => t.year).filter((y): y is number => y != null))];
    if (years.length) {
      const year = pick(years, rng);
      candidates = ctx.songs.filter((t) => t.year === year);
      // A single year says more than the era, so it replaces it.
      constraint = { year };
      phrase = ` released in **${year}**`;
    }
  }
  candidates = candidates.filter((t) => (val(t) ?? 0) > 0);
  if (candidates.length < 6) return null;

  // Aim at a value real songs have: start from one of them, then round.
  const sorted = [...candidates].sort((a, b) => val(b)! - val(a)!);
  const narrow = constraint != null || ctx.songPool !== "all";
  const lo = Math.floor(sorted.length * (narrow ? 0.05 : 0.02));
  const hi = Math.max(lo + 1, Math.floor(sorted.length * (narrow ? 0.7 : 0.25)));
  const anchor = val(pick(sorted.slice(lo, hi), rng))!;
  const target = niceNumber(anchor * (0.9 + rng() * 0.2), rng);
  let mode = modeFor(rng);
  if (!bestOf(candidates, val, target, mode)) mode = "closest";
  const best = bestOf(candidates, val, target, mode)!;

  const amount = `**${fmtAmount(target)}**`;
  const prompt = daily
    ? `Name a song${phrase} that got as close to ${amount} streams on ${fmtDate(pool.trackDate)} as you can${MODE_SUFFIX[mode]}.`
    : `Name a song${phrase} with as close to ${amount} all-time streams as you can${MODE_SUFFIX[mode]}.`;
  return {
    id: id(ctx),
    kind: "song",
    prompt,
    rule: RULES[mode] + RANK_NOTE,
    mode,
    scoring: "rank",
    unit,
    target,
    constraint,
    asOf: pool.trackDate,
    answer: null,
    best: { label: best.title, sub: best.artistName, value: val(best)! },
  };
}

// --- Name an artist ------------------------------------------------------------------

function artistQuestion(ctx: Ctx): Question | null {
  const { pool, rng } = ctx;
  const listeners = chance(0.65, rng) || !ctx.artists.some((a) => a.total);
  const unit: Unit = listeners ? "monthly listeners" : "streams";
  const val = (a: PoolArtist) => (listeners ? a.listeners : a.total);
  const candidates = ctx.artists.filter((a) => (val(a) ?? 0) > 0);
  if (candidates.length < 10) return null;
  const sorted = [...candidates].sort((a, b) => val(b)! - val(a)!);
  const anchor = val(pick(sorted.slice(Math.min(3, sorted.length - 1), Math.min(sorted.length, 400)), rng))!;
  const target = niceNumber(anchor * (0.9 + rng() * 0.2), rng);
  let mode = modeFor(rng);
  if (!bestOf(candidates, val, target, mode)) mode = "closest";
  const best = bestOf(candidates, val, target, mode)!;
  const amount = `**${fmtAmount(target)}**`;
  const who = `an artist${ctx.artistPhrase}`;
  return {
    id: id(ctx),
    kind: "artist",
    prompt: listeners
      ? `Name ${who} with as close to ${amount} monthly listeners as you can${MODE_SUFFIX[mode]}.`
      : `Name ${who} with as close to ${amount} all-time streams (all their songs) as you can${MODE_SUFFIX[mode]}.`,
    rule: RULES[mode] + ctx.artistRule + RANK_NOTE,
    mode,
    scoring: "rank",
    unit,
    target,
    constraint: ctx.poolConstraint,
    asOf: listeners ? (pool.listenerDate ?? pool.trackDate) : (pool.artistDate ?? pool.trackDate),
    answer: null,
    best: { label: best.name, value: val(best)! },
  };
}

// --- Guess a number ------------------------------------------------------------------

function numberQuestion(ctx: Ctx): Question | null {
  const { pool, rng, used } = ctx;
  const mode: TargetMode = chance(0.3, rng) ? "under" : "closest";
  const rule =
    (mode === "under" ? "Closest without going over wins (ratio counts: 10% off is 10% off)." : "Closest wins, over or under (ratio counts: 10% off is 10% off).") +
    RANK_NOTE;
  const make = (prompt: string, unit: Unit, answer: number, asOf: string): Question => ({
    id: id(ctx),
    kind: "number",
    prompt: prompt + (mode === "under" ? " Don't go over." : ""),
    rule,
    mode,
    scoring: "rank",
    unit,
    target: null,
    constraint: null,
    asOf,
    answer: Math.round(answer),
    best: null,
  });
  const fresh = <T extends { id: string }>(xs: T[]) => xs.filter((x) => !used.has(x.id));

  const r = rng();
  if (r < 0.35) {
    const choices = fresh(ctx.songs.slice(0, 300));
    if (!choices.length) return null;
    const t = pick(choices, rng);
    used.add(t.id);
    return make(`How many all-time streams does **${t.title}** by ${t.artistName} have?`, "streams", t.total, pool.trackDate);
  }
  if (r < 0.5) {
    const top = fresh(ctx.songs.filter((t) => t.daily).sort((a, b) => b.daily! - a.daily!).slice(0, 100));
    if (!top.length) return null;
    const t = pick(top, rng);
    used.add(t.id);
    return make(`How many streams did **${t.title}** by ${t.artistName} get on ${fmtDate(pool.trackDate)}?`, "daily streams", t.daily!, pool.trackDate);
  }
  if (r < 0.75) {
    const top = fresh(ctx.artists.filter((a) => a.listeners).sort((a, b) => b.listeners! - a.listeners!).slice(0, 250));
    if (!top.length) return null;
    const a = pick(top, rng);
    used.add(a.id);
    return make(`How many monthly listeners does **${a.name}** have?`, "monthly listeners", a.listeners!, pool.listenerDate ?? pool.trackDate);
  }
  if (r < 0.85) {
    const top = fresh(ctx.artists.filter((a) => a.total).sort((a, b) => b.total! - a.total!).slice(0, 200));
    if (!top.length) return null;
    const a = pick(top, rng);
    used.add(a.id);
    return make(`How many all-time streams does **${a.name}** have, across all their songs?`, "streams", a.total!, pool.artistDate ?? pool.trackDate);
  }
  // Counts: "How many songs have over 2B streams?" or one artist's billion-stream songs.
  if (chance(0.5, rng) || ctx.songPool !== "all") {
    // Thresholds that leave a fair number of songs in this pool.
    const options = [5e8, 1e9, 1.5e9, 2e9, 2.5e9, 3e9].filter((x) => {
      const n = ctx.songs.filter((t) => t.total >= x).length;
      return n >= 5 && n <= 800;
    });
    if (!options.length) return null;
    const threshold = pick(options, rng);
    const n = ctx.songs.filter((t) => t.total >= threshold).length;
    const prompt =
      ctx.songPool === "hits"
        ? `How many of today's top 200 songs have over **${fmtAmount(threshold)}** all-time streams?`
        : `How many ${ctx.poolNoun} have over **${fmtAmount(threshold)}** streams on Spotify?`;
    return make(prompt, "songs", n, pool.trackDate);
  }
  const counts = new Map<string, number>();
  for (const t of pool.tracks) if (t.total >= 1e9 && t.artistIds[0]) counts.set(t.artistIds[0], (counts.get(t.artistIds[0]) ?? 0) + 1);
  const artists = fresh(pool.artists.filter((a) => (counts.get(a.id) ?? 0) >= 3));
  if (!artists.length) return null;
  const a = pick(artists, rng);
  used.add(a.id);
  return make(`How many songs led by **${a.name}** have over **1B** streams?`, "songs", counts.get(a.id)!, pool.trackDate);
}

// --- Guess a year ------------------------------------------------------------------------

function yearQuestion(ctx: Ctx): Question | null {
  const { pool, rng, used } = ctx;
  const minTotal = ctx.songPool === "all" ? 3e8 : 5e7;
  const songs = ctx.songs.filter((t) => t.year != null && t.total >= minTotal && !used.has(t.id)).slice(0, 600);
  if (!songs.length) return null;
  const t = pick(songs, rng);
  used.add(t.id);
  return {
    id: id(ctx),
    kind: "year",
    prompt: `What year was **${t.title}** by ${t.artistName} released?`,
    rule: "100 points if exact, 60 if a year off, 30 if two, 10 if three.",
    mode: "closest",
    scoring: "accuracy",
    unit: "year",
    target: null,
    constraint: null,
    asOf: pool.trackDate,
    answer: t.year!,
    best: null,
  };
}

const MAKERS: Record<QuestionKind, (ctx: Ctx) => Question | null> = {
  song: songQuestion,
  artist: artistQuestion,
  number: numberQuestion,
  year: yearQuestion,
};

/** `count` questions mixing the chosen kinds, never the same kind twice in a row when there's a choice. */
export async function makeQuestions(count: number, kinds: QuestionKind[], songPool: SongPool = "all", rng: Rng = Math.random): Promise<Question[]> {
  const pool = await getPool();
  if (!pool.tracks.length) return [];
  const ctx: Ctx = { pool, rng, used: new Set(), n: 1, songPool, ...poolContext(pool, songPool) };
  if (ctx.songs.length < 10) return [];
  const order: QuestionKind[] = [];
  while (order.length < count) {
    const bag = [...kinds].sort(() => rng() - 0.5);
    if (order.length && bag.length > 1 && bag[0] === order[order.length - 1]) bag.push(bag.shift()!);
    order.push(...bag);
  }
  const out: Question[] = [];
  const prompts = new Set<string>();
  for (const kind of order.slice(0, count)) {
    let q: Question | null = null;
    // No repeats: neither the same prompt nor the same target twice (e.g. 800M streams with a different rule).
    const keys = (x: Question) => [x.prompt, `${x.kind}|${x.unit}|${x.target ?? x.prompt}`];
    const seen = (x: Question) => keys(x).some((k) => prompts.has(k));
    for (let tries = 0; tries < 8 && (!q || seen(q)); tries++) q = MAKERS[kind](ctx);
    if (q && !seen(q)) {
      for (const k of keys(q)) prompts.add(k);
      out.push(q);
    }
  }
  return out;
}
