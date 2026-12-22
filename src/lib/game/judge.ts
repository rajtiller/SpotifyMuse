/** Looks up the songs and artists players named, and checks them against the question. */
import type { Question, Resolution } from "@/game/types";
import { findArtists, findTracks } from "@/lib/query/resolve";
import { getPool, type PoolTrack } from "./pool";

const THRESHOLD = 0.6;

/** "Levitating by Dua Lipa", "Levitating - Dua Lipa" → title and artist. */
export function splitSongGuess(text: string): { title: string; artist: string | null } {
  const by = text.match(/^(.+?)\s+(?:by|from)\s+(.+)$/i);
  if (by) return { title: by[1].trim(), artist: by[2].trim() };
  const dash = text.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) return { title: dash[1].trim(), artist: dash[2].trim() };
  return { title: text.trim(), artist: null };
}

type Guess = { playerId: string; entry: number; text: string; pickId?: string };
type Found = Omit<Resolution, "entry">;

export async function judge(q: Question, guesses: Guess[]): Promise<Resolution[]> {
  const pool = await getPool();
  const out: Resolution[] = [];
  // The same name typed by several players is looked up once.
  const memo = new Map<string, Found>();
  for (const g of guesses) {
    const key = `${g.pickId ?? ""}|${g.text.toLowerCase().trim()}`;
    try {
      let r = memo.get(key);
      if (!r) {
        r = q.kind === "artist" ? await judgeArtist(q, g, pool) : await judgeSong(q, g, pool);
        memo.set(key, r);
      }
      out.push({ ...r, playerId: g.playerId, entry: g.entry });
    } catch {
      out.push({ playerId: g.playerId, entry: g.entry, found: false, problem: "Couldn't look this up" });
    }
  }
  return out;
}

async function judgeSong(q: Question, g: { playerId: string; text: string; pickId?: string }, pool: Awaited<ReturnType<typeof getPool>>): Promise<Found> {
  const value = (t: PoolTrack) => (q.unit === "daily streams" ? t.daily : t.total);
  let track = g.pickId ? pool.trackById.get(g.pickId) : undefined;
  let nearMiss: { title: string; artistName: string } | null = null;
  if (!track) {
    const { title, artist } = splitSongGuess(g.text);
    // With "a song by X", X is a fair guess for the artist when none was typed.
    const tries = artist ? [[title, artist], [g.text, null]] : [[title, q.constraint?.artistName ?? null], [title, null]];
    for (const [t, a] of tries) {
      const matches = await findTracks(t!, a, 5);
      const good = matches.filter((m) => m.score >= THRESHOLD);
      const inPool = good.find((m) => pool.trackById.has(m.item.id));
      if (inPool) {
        track = pool.trackById.get(inPool.item.id);
        break;
      }
      if (good[0] && !nearMiss) nearMiss = good[0].item;
    }
  }
  if (!track) {
    return nearMiss
      ? { playerId: g.playerId, found: true, label: nearMiss.title, sub: nearMiss.artistName, problem: "Not in kworb's lists (songs with 100M+ streams)" }
      : { playerId: g.playerId, found: false, problem: "Couldn't find that song" };
  }
  const v = value(track);
  const res: Found = { playerId: g.playerId, found: true, label: track.title, sub: track.artistName, value: v ?? undefined };
  if (v == null) res.problem = "kworb has no daily count for it";
  else if (q.constraint?.artistId && !track.artistIds.includes(q.constraint.artistId)) res.problem = `Not by ${q.constraint.artistName}`;
  else if (q.constraint?.year && track.year !== q.constraint.year) {
    res.problem = track.year ? `Released in ${track.year}, not ${q.constraint.year}` : `Not on kworb's ${q.constraint.year} list`;
  } else if (q.constraint?.yearFrom != null && !(track.year != null && track.year >= q.constraint.yearFrom && track.year <= (q.constraint.yearTo ?? 9999))) {
    const era = `${q.constraint.yearFrom}s`;
    res.problem = track.year ? `Released in ${track.year}, not the ${era}` : `Not on kworb's ${era} release lists`;
  } else if (q.constraint?.hits && !pool.hits.has(track.id)) res.problem = "Not in today's top 200";
  return res;
}

async function judgeArtist(q: Question, g: { playerId: string; text: string; pickId?: string }, pool: Awaited<ReturnType<typeof getPool>>): Promise<Found> {
  let artist = g.pickId ? pool.artistById.get(g.pickId) : undefined;
  if (!artist) {
    const m = (await findArtists(g.text, 3)).find((x) => x.score >= THRESHOLD);
    if (!m) return { playerId: g.playerId, found: false, problem: "Couldn't find that artist" };
    artist = pool.artistById.get(m.item.id);
    if (!artist) return { playerId: g.playerId, found: true, label: m.item.name, problem: "No numbers on kworb for this artist" };
  }
  const v = q.unit === "monthly listeners" ? artist.listeners : artist.total;
  // Era and hits games: the artist needs a song in the pool.
  const c = q.constraint;
  if (c?.hits || c?.yearFrom != null) {
    const id = artist.id;
    const fits = (t: PoolTrack) =>
      t.artistIds.includes(id) && (c.hits ? pool.hits.has(t.id) : t.year != null && t.year >= c.yearFrom! && t.year <= (c.yearTo ?? 9999));
    if (!pool.tracks.some(fits)) {
      const problem = c.hits ? "No song in today's top 200" : `No ${c.yearFrom}s song on kworb`;
      return { playerId: g.playerId, found: true, label: artist.name, value: v ?? undefined, problem };
    }
  }
  if (v == null) {
    return {
      playerId: g.playerId,
      found: true,
      label: artist.name,
      problem: q.unit === "monthly listeners" ? "Not in kworb's top monthly listeners list" : "No all-time total on kworb",
    };
  }
  return { playerId: g.playerId, found: true, label: artist.name, value: v };
}
