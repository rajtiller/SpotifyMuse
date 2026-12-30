/**
 * Every song kworb lists for one artist. kworb's all-time list stops at Spotify's
 * top 2,500 songs, so most artists have only a few there; its lists by release
 * year add every song with over 100 million streams (up to 1,000 per list).
 */
import { prisma } from "@/lib/db";

export interface ArtistSong {
  id: string;
  title: string;
  artistName: string;
  total: number;
  daily: number | null;
  /** Position in the all-time list, or null when the song is only in a release-year list. */
  allTime: number | null;
  release: { from: number; to: number } | null;
}

/** kworb caps each release-year list at 1,000 songs; a few rows are lost to duplicates. */
const FULL_LIST = 950;

/** Songs by most all-time streams first, and the total above which no song is missing. */
export async function artistSongs(artistId: string): Promise<{ songs: ArtistSong[]; completeAbove: number }> {
  const links = await prisma.trackArtist.findMany({ where: { artistId }, select: { trackId: true } });
  const trackId = { in: links.map((l) => l.trackId) };
  const date = (await prisma.trackStat.aggregate({ _max: { date: true } }))._max.date;
  const [stats, releases, lists] = await Promise.all([
    date ? prisma.trackStat.findMany({ where: { date, trackId }, include: { track: true } }) : [],
    prisma.songRelease.findMany({ where: { trackId }, include: { track: true } }),
    prisma.songRelease.groupBy({ by: ["yearFrom", "yearTo"], _count: true, _min: { totalStreams: true } }),
  ]);
  const totals = stats.length ? (await prisma.trackStat.findMany({ where: { date: date! }, select: { totalStreams: true } })).map((r) => r.totalStreams) : [];

  const byId = new Map<string, ArtistSong & { key: string }>();
  for (const r of releases) {
    byId.set(r.trackId, {
      id: r.trackId, title: r.track.title, artistName: r.track.artistName, key: `${r.track.titleKey}|${r.track.artistName}`,
      total: r.totalStreams, daily: r.dailyStreams, allTime: null, release: { from: r.yearFrom, to: r.yearTo },
    });
  }
  for (const s of stats) {
    byId.set(s.trackId, {
      id: s.trackId, title: s.track.title, artistName: s.track.artistName, key: `${s.track.titleKey}|${s.track.artistName}`,
      total: s.totalStreams, daily: s.dailyStreams, allTime: totals.filter((t) => t > s.totalStreams).length + 1, release: byId.get(s.trackId)?.release ?? null,
    });
  }

  // The two lists sometimes give one song two IDs. Same title and credit with nearly the same total is one song.
  const songs: (ArtistSong & { key: string })[] = [];
  for (const s of [...byId.values()].sort((a, b) => b.total - a.total || (a.allTime ?? Infinity) - (b.allTime ?? Infinity))) {
    const twin = songs.find((x) => x.key === s.key && x.total - s.total <= x.total * 0.02);
    if (!twin) songs.push(s);
    else {
      twin.release ??= s.release;
      twin.allTime ??= s.allTime;
    }
  }
  const completeAbove = Math.max(1e8, ...lists.filter((l) => l._count >= FULL_LIST).map((l) => l._min.totalStreams ?? 0));
  return { songs: songs.map(({ key: _key, ...s }) => s), completeAbove };
}
