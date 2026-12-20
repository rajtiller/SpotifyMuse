import type { PrismaClient } from "@prisma/client";

/** A portable dump of the database, used to seed fresh installs without network access. */
export interface Snapshot {
  version: 1;
  createdAt: string;
  artists: { id: string; name: string; nameKey: string }[];
  tracks: { id: string; title: string; titleKey: string; artistName: string }[];
  trackArtists: { trackId: string; artistId: string; position: number }[];
  trackStats: Record<string, unknown>[];
  artistStats: Record<string, unknown>[];
  listenerStats: Record<string, unknown>[];
  chartEntries: Record<string, unknown>[];
  chartTotals: Record<string, unknown>[];
  scrapeRuns: Record<string, unknown>[];
  /** Added later: older snapshots don't have them. */
  songReleases?: Record<string, unknown>[];
  albums?: Record<string, unknown>[];
}

export async function exportSnapshot(db: PrismaClient): Promise<Snapshot> {
  const [artists, tracks, trackArtists, trackStats, artistStats, listenerStats, chartEntries, chartTotals, scrapeRuns, songReleases, albums] =
    await Promise.all([
      db.artist.findMany({ select: { id: true, name: true, nameKey: true } }),
      db.track.findMany({ select: { id: true, title: true, titleKey: true, artistName: true } }),
      db.trackArtist.findMany(),
      db.trackStat.findMany(),
      db.artistStat.findMany(),
      db.listenerStat.findMany(),
      db.chartEntry.findMany({ omit: { id: true } }),
      db.chartTotal.findMany(),
      db.scrapeRun.findMany({ where: { status: "ok" }, omit: { id: true } }),
      db.songRelease.findMany(),
      db.album.findMany(),
    ]);
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    artists,
    tracks,
    trackArtists,
    trackStats,
    artistStats,
    listenerStats,
    chartEntries,
    chartTotals,
    scrapeRuns,
    songReleases,
    albums,
  };
}

/** Bulk-insert a snapshot into an empty database. Returns the number of rows written. */
export async function importSnapshot(db: PrismaClient, s: Snapshot): Promise<number> {
  let n = 0;
  const chunk = async <T>(rows: T[], insert: (batch: T[]) => Promise<{ count: number }>) => {
    for (let i = 0; i < rows.length; i += 500) n += (await insert(rows.slice(i, i + 500))).count;
  };
  await chunk(s.artists, (data) => db.artist.createMany({ data }));
  await chunk(s.tracks, (data) => db.track.createMany({ data }));
  await chunk(s.trackArtists, (data) => db.trackArtist.createMany({ data }));
  await chunk(s.trackStats, (data) => db.trackStat.createMany({ data: data as never }));
  await chunk(s.artistStats, (data) => db.artistStat.createMany({ data: data as never }));
  await chunk(s.listenerStats, (data) => db.listenerStat.createMany({ data: data as never }));
  await chunk(s.chartEntries, (data) => db.chartEntry.createMany({ data: data as never }));
  await chunk(s.chartTotals, (data) => db.chartTotal.createMany({ data: data as never }));
  await chunk(s.scrapeRuns, (data) => db.scrapeRun.createMany({ data: data as never }));
  await chunk(s.songReleases ?? [], (data) => db.songRelease.createMany({ data: data as never }));
  await chunk(s.albums ?? [], (data) => db.album.createMany({ data: data as never }));
  return n;
}
