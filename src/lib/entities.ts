import { prisma } from "@/lib/db";
import { countryName } from "@/lib/countries";

/** Latest chart date per (country, chartType). */
async function latestChartDates() {
  const rows = await prisma.chartEntry.groupBy({ by: ["country", "chartType"], _max: { chartDate: true } });
  return rows.map((r) => ({ country: r.country, chartType: r.chartType, date: r._max.chartDate! }));
}

async function latestDate(model: "trackStat" | "artistStat" | "listenerStat") {
  const agg =
    model === "trackStat"
      ? await prisma.trackStat.aggregate({ _max: { date: true } })
      : model === "artistStat"
        ? await prisma.artistStat.aggregate({ _max: { date: true } })
        : await prisma.listenerStat.aggregate({ _max: { date: true } });
  return agg._max.date;
}

async function currentCharts(trackIds: string[]) {
  const latest = await latestChartDates();
  if (!latest.length || !trackIds.length) return [];
  const entries = await prisma.chartEntry.findMany({
    where: { trackId: { in: trackIds }, OR: latest.map((l) => ({ country: l.country, chartType: l.chartType, chartDate: l.date })) },
    orderBy: [{ position: "asc" }],
  });
  return entries.map((e) => ({ ...e, market: countryName(e.country) }));
}

export async function getArtist(id: string) {
  const artist = await prisma.artist.findUnique({ where: { id } });
  if (!artist) return null;
  const [tDate, aDate, lDate] = await Promise.all([latestDate("trackStat"), latestDate("artistStat"), latestDate("listenerStat")]);
  const trackIds = (await prisma.trackArtist.findMany({ where: { artistId: id }, select: { trackId: true } })).map((t) => t.trackId);
  const [stat, listeners, streamHistory, listenerHistory, songs, charts] = await Promise.all([
    aDate ? prisma.artistStat.findUnique({ where: { artistId_date: { artistId: id, date: aDate } } }) : null,
    lDate ? prisma.listenerStat.findUnique({ where: { artistId_date: { artistId: id, date: lDate } } }) : null,
    prisma.artistStat.findMany({ where: { artistId: id }, orderBy: { date: "asc" }, take: 400 }),
    prisma.listenerStat.findMany({ where: { artistId: id }, orderBy: { date: "asc" }, take: 400 }),
    tDate
      ? prisma.trackStat.findMany({
          where: { date: tDate, trackId: { in: trackIds } },
          orderBy: { totalStreams: "desc" },
          take: 50,
          include: { track: true },
        })
      : [],
    currentCharts(trackIds),
  ]);
  return { artist, stat, listeners, streamHistory, listenerHistory, songs, charts, dates: { tDate, aDate, lDate } };
}

export async function getTrack(id: string) {
  const track = await prisma.track.findUnique({
    where: { id },
    include: { artists: { include: { artist: true }, orderBy: { position: "asc" } } },
  });
  if (!track) return null;
  const tDate = await latestDate("trackStat");
  const [stat, history, globalPositions, charts, totals] = await Promise.all([
    tDate ? prisma.trackStat.findUnique({ where: { trackId_date: { trackId: id, date: tDate } } }) : null,
    prisma.trackStat.findMany({ where: { trackId: id }, orderBy: { date: "asc" }, take: 400 }),
    prisma.chartEntry.findMany({ where: { trackId: id, country: "global", chartType: "daily" }, orderBy: { chartDate: "asc" }, take: 400 }),
    currentCharts([id]),
    prisma.chartTotal.findMany({ where: { trackId: id }, orderBy: [{ country: "asc" }, { chartType: "asc" }] }),
  ]);
  const rank = stat ? (await prisma.trackStat.count({ where: { date: tDate!, totalStreams: { gt: stat.totalStreams } } })) + 1 : null;
  return { track, stat, rank, history, globalPositions, charts, totals, tDate };
}
