/**
 * The latest numbers for every song and artist, for building and checking game
 * questions. Cached in memory and rebuilt every 10 minutes.
 */
import { prisma } from "@/lib/db";
import { nameKey } from "@/lib/text";

export interface PoolTrack {
  id: string;
  title: string;
  artistName: string;
  artistIds: string[];
  total: number;
  daily: number | null;
  /** Exact release year (2010 on; earlier songs are listed by era). */
  year: number | null;
}

export interface PoolArtist {
  id: string;
  name: string;
  total: number | null;
  listeners: number | null;
}

export interface Pool {
  builtAt: number;
  trackDate: string;
  artistDate: string | null;
  listenerDate: string | null;
  tracks: PoolTrack[];
  trackById: Map<string, PoolTrack>;
  artists: PoolArtist[];
  artistById: Map<string, PoolArtist>;
  /** Today's top songs by daily streams ("current hits"). */
  hits: Set<string>;
}

export const HITS_COUNT = 200;

let cached: Pool | null = null;
let building: Promise<Pool> | null = null;
const TTL = 10 * 60 * 1000;

export async function getPool(): Promise<Pool> {
  if (cached && Date.now() - cached.builtAt < TTL) return cached;
  building ??= build().finally(() => (building = null));
  cached = await building;
  return cached;
}

async function build(): Promise<Pool> {
  const [t, a, l, r] = await Promise.all([
    prisma.trackStat.aggregate({ _max: { date: true } }),
    prisma.artistStat.aggregate({ _max: { date: true } }),
    prisma.listenerStat.aggregate({ _max: { date: true } }),
    prisma.songRelease.aggregate({ _max: { date: true } }),
  ]);
  const trackDate = t._max.date;
  const releaseDate = r._max.date;
  const [stats, releases, artistStats, listeners] = await Promise.all([
    trackDate ? prisma.trackStat.findMany({ where: { date: trackDate }, select: { trackId: true, totalStreams: true, dailyStreams: true } }) : [],
    releaseDate
      ? prisma.songRelease.findMany({ where: { date: releaseDate }, select: { trackId: true, totalStreams: true, dailyStreams: true, yearFrom: true, yearTo: true } })
      : [],
    a._max.date ? prisma.artistStat.findMany({ where: { date: a._max.date }, select: { artistId: true, totalStreams: true } }) : [],
    l._max.date ? prisma.listenerStat.findMany({ where: { date: l._max.date }, select: { artistId: true, listeners: true } }) : [],
  ]);

  // Totals: the newer of the all-time list and the release-year lists.
  const nums = new Map<string, { total: number; daily: number | null; year: number | null }>();
  const statsNewer = (trackDate ?? "") >= (releaseDate ?? "");
  for (const s of statsNewer ? [] : stats) nums.set(s.trackId, { total: s.totalStreams, daily: s.dailyStreams, year: null });
  for (const x of releases) {
    nums.set(x.trackId, { total: x.totalStreams, daily: x.dailyStreams, year: x.yearFrom === x.yearTo ? x.yearFrom : null });
  }
  if (statsNewer) {
    for (const s of stats) {
      const prev = nums.get(s.trackId);
      nums.set(s.trackId, { total: s.totalStreams, daily: s.dailyStreams ?? prev?.daily ?? null, year: prev?.year ?? null });
    }
  }

  // Songs kworb lists as plain text have no artist links: match their credit by name instead.
  const allArtists = await prisma.artist.findMany({ select: { id: true, nameKey: true } });
  const artistByKey = new Map(allArtists.map((x) => [x.nameKey, x.id]));
  const byName = (credit: string) =>
    credit
      .split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bwith\b|\bx\b)\s*/i)
      .map((n) => artistByKey.get(nameKey(n)))
      .filter((x): x is string => !!x);

  const ids = [...nums.keys()];
  const tracks: PoolTrack[] = [];
  const credits = new Map<string, string[]>();
  for (let i = 0; i < ids.length; i += 5000) {
    const chunk = ids.slice(i, i + 5000);
    const [rows, links] = await Promise.all([
      prisma.track.findMany({ where: { id: { in: chunk } }, select: { id: true, title: true, artistName: true } }),
      prisma.trackArtist.findMany({ where: { trackId: { in: chunk } }, select: { trackId: true, artistId: true }, orderBy: { position: "asc" } }),
    ]);
    for (const k of links) credits.set(k.trackId, [...(credits.get(k.trackId) ?? []), k.artistId]);
    for (const row of rows) {
      const n = nums.get(row.id)!;
      tracks.push({ ...row, artistIds: credits.get(row.id) ?? byName(row.artistName), total: n.total, daily: n.daily, year: n.year });
    }
  }
  // One recording sometimes appears under two IDs (different credits): keep one per title and total.
  const seen = new Set<string>();
  const unique = tracks
    .sort((x, y) => y.artistIds.length - x.artistIds.length)
    .filter((x) => {
      const key = `${x.title.toLowerCase()}|${x.total}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((x, y) => y.total - x.total);

  const artistNums = new Map<string, { total: number | null; listeners: number | null }>();
  for (const s of artistStats) artistNums.set(s.artistId, { total: s.totalStreams, listeners: null });
  for (const x of listeners) artistNums.set(x.artistId, { total: artistNums.get(x.artistId)?.total ?? null, listeners: x.listeners });
  const names = await prisma.artist.findMany({ where: { id: { in: [...artistNums.keys()] } }, select: { id: true, name: true } });
  const artists = names.map((n) => ({ id: n.id, name: n.name, ...artistNums.get(n.id)! }));

  return {
    builtAt: Date.now(),
    trackDate: [trackDate, releaseDate].filter(Boolean).sort().at(-1) ?? "",
    artistDate: a._max.date,
    listenerDate: l._max.date,
    tracks: unique,
    trackById: new Map(tracks.map((x) => [x.id, x])),
    artists,
    artistById: new Map(artists.map((x) => [x.id, x])),
    hits: new Set(unique.filter((x) => x.daily).sort((x, y) => y.daily! - x.daily!).slice(0, HITS_COUNT).map((x) => x.id)),
  };
}
