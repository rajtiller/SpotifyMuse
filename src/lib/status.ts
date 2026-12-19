import { prisma } from "@/lib/db";

export interface DataStatus {
  lastUpdated: string | null; // ISO time of the latest successful scrape
  dataDate: string | null; // newest data date across sources
  counts: { tracks: number; artists: number; chartEntries: number; snapshots: number };
  markets: string[];
  sources: { source: string; status: string; dataDate: string | null; finishedAt: string | null; rows: number; error: string | null }[];
}

export async function getStatus(): Promise<DataStatus> {
  const [last, tracks, artists, chartEntries, snapshotDates, markets, runs] = await Promise.all([
    prisma.scrapeRun.findFirst({ where: { status: "ok" }, orderBy: { finishedAt: "desc" } }),
    prisma.track.count(),
    prisma.artist.count(),
    prisma.chartEntry.count(),
    prisma.trackStat.findMany({ distinct: ["date"], select: { date: true } }),
    prisma.chartEntry.findMany({ distinct: ["country"], select: { country: true } }),
    prisma.scrapeRun.findMany({ orderBy: { startedAt: "desc" }, take: 200 }),
  ]);
  const latestBySource = new Map<string, (typeof runs)[number]>();
  for (const r of runs) if (!latestBySource.has(r.source)) latestBySource.set(r.source, r);
  const dataDate = runs.filter((r) => r.status === "ok" && r.dataDate).map((r) => r.dataDate!).sort().at(-1) ?? null;
  return {
    lastUpdated: last?.finishedAt?.toISOString() ?? null,
    dataDate,
    counts: { tracks, artists, chartEntries, snapshots: snapshotDates.length },
    markets: markets.map((m) => m.country).sort((a, b) => (a === "global" ? -1 : b === "global" ? 1 : a.localeCompare(b))),
    sources: [...latestBySource.values()]
      .sort((a, b) => a.source.localeCompare(b.source))
      .map((r) => ({
        source: r.source,
        status: r.status,
        dataDate: r.dataDate,
        finishedAt: r.finishedAt?.toISOString() ?? null,
        rows: r.rows,
        error: r.error,
      })),
  };
}
