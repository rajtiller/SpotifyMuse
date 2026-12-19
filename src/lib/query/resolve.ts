/**
 * Fuzzy resolution of song and artist names to database IDs. Keeps a small
 * in-memory index (a few thousand rows) that is rebuilt every few minutes.
 */
import { prisma } from "@/lib/db";
import { baseTitleKey, nameKey, similarity } from "@/lib/text";

interface ArtistEntry {
  id: string;
  name: string;
  key: string;
  popularity: number;
}
interface TrackEntry {
  id: string;
  title: string;
  artistName: string;
  key: string;
  baseKey: string;
  artistKey: string;
  artistIds: string[];
  popularity: number;
}

interface Index {
  builtAt: number;
  artists: ArtistEntry[];
  tracks: TrackEntry[];
}

let index: Index | null = null;
let building: Promise<Index> | null = null;
const TTL = 5 * 60 * 1000;

export function invalidateIndex() {
  index = null;
}

async function build(): Promise<Index> {
  const [artists, tracks, links, latestTrackDate, latestArtistDate, latestListenerDate] = await Promise.all([
    prisma.artist.findMany({ select: { id: true, name: true, nameKey: true } }),
    prisma.track.findMany({ select: { id: true, title: true, titleKey: true, artistName: true } }),
    prisma.trackArtist.findMany({ select: { trackId: true, artistId: true, position: true }, orderBy: { position: "asc" } }),
    prisma.trackStat.aggregate({ _max: { date: true } }),
    prisma.artistStat.aggregate({ _max: { date: true } }),
    prisma.listenerStat.aggregate({ _max: { date: true } }),
  ]);
  const [trackPop, artistPop, listenerPop, chartPop] = await Promise.all([
    latestTrackDate._max.date
      ? prisma.trackStat.findMany({ where: { date: latestTrackDate._max.date }, select: { trackId: true, totalStreams: true } })
      : [],
    latestArtistDate._max.date
      ? prisma.artistStat.findMany({ where: { date: latestArtistDate._max.date }, select: { artistId: true, totalStreams: true } })
      : [],
    latestListenerDate._max.date
      ? prisma.listenerStat.findMany({ where: { date: latestListenerDate._max.date }, select: { artistId: true, listeners: true } })
      : [],
    prisma.chartTotal.findMany({ select: { trackId: true, totalStreams: true } }),
  ]);

  const tPop = new Map<string, number>();
  for (const c of chartPop) tPop.set(c.trackId, Math.max(tPop.get(c.trackId) ?? 0, c.totalStreams ?? 0));
  for (const t of trackPop) tPop.set(t.trackId, Math.max(tPop.get(t.trackId) ?? 0, t.totalStreams));
  const aPop = new Map<string, number>();
  for (const a of artistPop) aPop.set(a.artistId, a.totalStreams);
  for (const l of listenerPop) aPop.set(l.artistId, Math.max(aPop.get(l.artistId) ?? 0, l.listeners * 50));

  const byTrack = new Map<string, string[]>();
  for (const l of links) {
    const arr = byTrack.get(l.trackId) ?? [];
    arr.push(l.artistId);
    byTrack.set(l.trackId, arr);
  }

  return {
    builtAt: Date.now(),
    artists: artists.map((a) => ({ id: a.id, name: a.name, key: a.nameKey, popularity: aPop.get(a.id) ?? 0 })),
    tracks: tracks.map((t) => ({
      id: t.id,
      title: t.title,
      artistName: t.artistName,
      key: t.titleKey,
      baseKey: baseTitleKey(t.title),
      artistKey: nameKey(t.artistName),
      artistIds: byTrack.get(t.id) ?? [],
      popularity: tPop.get(t.id) ?? 0,
    })),
  };
}

async function getIndex(): Promise<Index> {
  if (index && Date.now() - index.builtAt < TTL) return index;
  building ??= build().finally(() => {
    building = null;
  });
  index = await building;
  return index;
}

function textScore(query: string, key: string, baseKey = key): number {
  if (!query || !key) return 0;
  if (key === query) return 1;
  if (baseKey === query) return 0.96;
  if (key.startsWith(query + " ") || baseKey.startsWith(query + " ")) return 0.86;
  if (` ${key} `.includes(` ${query} `)) return 0.78;
  const sim = Math.max(similarity(query, key), similarity(query, baseKey));
  return sim >= 0.75 ? sim * 0.9 : sim * 0.5;
}

/** Popularity tie-breaker in [0, 0.04]: the more streamed of two equal matches wins. */
function popBonus(pop: number) {
  return pop > 0 ? Math.min(0.04, Math.log10(pop) / 250) : 0;
}

export interface Match<T> {
  item: T;
  score: number;
}

export async function findArtists(name: string, limit = 5): Promise<Match<ArtistEntry>[]> {
  const idx = await getIndex();
  const q = nameKey(name.replace(/^the\s+/i, (m) => m)); // keep "The" — kworb keeps it too
  const qNoThe = q.replace(/^the /, "");
  return idx.artists
    .map((a) => ({ item: a, score: Math.max(textScore(q, a.key), textScore(qNoThe, a.key.replace(/^the /, "")) - 0.01) + popBonus(a.popularity) }))
    .filter((m) => m.score > 0.45)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export async function findTracks(title: string, artist: string | null, limit = 5): Promise<Match<TrackEntry>[]> {
  const idx = await getIndex();
  const q = nameKey(title);
  const artistMatches = artist ? await findArtists(artist, 3) : [];
  const artistIds = new Set(artistMatches.filter((m) => m.score > 0.7).map((m) => m.item.id));
  const aKey = artist ? nameKey(artist) : null;
  return idx.tracks
    .map((t) => {
      let score = textScore(q, t.key, t.baseKey);
      if (artist) {
        const credited = t.artistIds.some((id) => artistIds.has(id)) || (aKey ? t.artistKey.includes(aKey) : false);
        score = credited ? score + 0.05 : score - 0.3;
      }
      return { item: t, score: score + popBonus(t.popularity) };
    })
    .filter((m) => m.score > 0.45)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export type ArtistMatch = ArtistEntry;
export type TrackMatch = TrackEntry;
