import type { Prisma, PrismaClient } from "@prisma/client";
import { nameKey } from "@/lib/text";
import { utcDate } from "./parse";
import type { Credit, Parsed } from "./sources";

type Op = Prisma.PrismaPromise<unknown>;

/** Runs Prisma operations in batched transactions (keeps SQLite fast and Postgres round-trips low). */
async function runBatched(db: PrismaClient, ops: Op[], size = 400) {
  for (let i = 0; i < ops.length; i += size) {
    await db.$transaction(ops.slice(i, i + size));
  }
}

/** Collects artist / track upserts once per scrape run, so shared entities are written only once. */
export class EntityWriter {
  private artists = new Map<string, string>();
  private tracks = new Map<string, Credit>();

  artist(id: string, name: string) {
    if (!this.artists.has(id)) this.artists.set(id, name);
  }

  track(c: Credit) {
    if (!this.tracks.has(c.trackId)) this.tracks.set(c.trackId, c);
    for (const a of c.artists) this.artist(a.id, a.name);
  }

  async flush(db: PrismaClient) {
    const ops: Op[] = [];
    for (const [id, name] of this.artists) {
      ops.push(
        db.artist.upsert({
          where: { id },
          create: { id, name, nameKey: nameKey(name) },
          update: { name, nameKey: nameKey(name) },
        }),
      );
    }
    await runBatched(db, ops);
    const trackOps: Op[] = [];
    for (const c of this.tracks.values()) {
      trackOps.push(
        db.track.upsert({
          where: { id: c.trackId },
          create: { id: c.trackId, title: c.title, titleKey: nameKey(c.title), artistName: c.artistName },
          update: { title: c.title, titleKey: nameKey(c.title), artistName: c.artistName },
        }),
      );
      c.artists.forEach((a, position) =>
        trackOps.push(
          db.trackArtist.upsert({
            where: { trackId_artistId: { trackId: c.trackId, artistId: a.id } },
            create: { trackId: c.trackId, artistId: a.id, position },
            update: { position },
          }),
        ),
      );
    }
    await runBatched(db, trackOps);
    this.artists.clear();
    this.tracks.clear();
  }
}

const creditKey = (artistName: string, title: string) => `${nameKey(artistName)}|${nameKey(title)}`;

/**
 * kworb's list pages (songs, artists, listeners) don't print a date. They are
 * regenerated together with the daily charts, so they share the date of the
 * newest global daily chart; without one, assume yesterday (UTC).
 */
async function referenceDate(db: PrismaClient): Promise<string> {
  const agg = await db.chartEntry.aggregate({ where: { country: "global", chartType: "daily" }, _max: { chartDate: true } });
  return agg._max.chartDate ?? utcDate(1);
}

/**
 * songs.html is plain text ("The Weeknd - Blinding Lights") with no Spotify IDs.
 * Link each row to a track already known from the chart pages (same lead
 * artist and title), and to the lead artist's ID. Unmatched rows keep a stable
 * synthetic ID until a chart page supplies the real one (see reconcileSyntheticTracks).
 */
async function linkSongRows(db: PrismaClient, rows: Credit[]): Promise<void> {
  const [tracks, totals, artists, artistStats] = await Promise.all([
    db.track.findMany({ where: { NOT: { id: { startsWith: "x" } } }, select: { id: true, title: true, artistName: true } }),
    db.chartTotal.findMany({ where: { country: "global", chartType: "daily" }, select: { trackId: true, totalStreams: true } }),
    db.artist.findMany({ select: { id: true, nameKey: true } }),
    db.artistStat.findMany({ distinct: ["artistId"], select: { artistId: true, totalStreams: true }, orderBy: { date: "desc" } }),
  ]);
  const weight = new Map(totals.map((t) => [t.trackId, t.totalStreams ?? 0]));
  const byKey = new Map<string, string>();
  for (const t of tracks) {
    const k = creditKey(t.artistName, t.title);
    const cur = byKey.get(k);
    if (!cur || (weight.get(t.id) ?? 0) > (weight.get(cur) ?? 0)) byKey.set(k, t.id);
  }
  const aWeight = new Map(artistStats.map((a) => [a.artistId, a.totalStreams]));
  const artistByKey = new Map<string, string>();
  for (const a of artists) {
    const cur = artistByKey.get(a.nameKey);
    if (!cur || (aWeight.get(a.id) ?? 0) > (aWeight.get(cur) ?? 0)) artistByKey.set(a.nameKey, a.id);
  }
  for (const r of rows) {
    const id = byKey.get(creditKey(r.artistName, r.title));
    if (id) r.trackId = id;
    if (!r.artists.length) {
      const aid = artistByKey.get(nameKey(r.artistName));
      if (aid) r.artists = [{ id: aid, name: r.artistName }];
    }
  }
}

/** Merge synthetic tracks into real ones once a chart page has supplied the Spotify ID. Returns merges made. */
export async function reconcileSyntheticTracks(db: PrismaClient): Promise<number> {
  const synthetic = await db.track.findMany({ where: { id: { startsWith: "x" } }, select: { id: true, title: true, artistName: true } });
  if (!synthetic.length) return 0;
  const real = await db.track.findMany({ where: { NOT: { id: { startsWith: "x" } } }, select: { id: true, title: true, artistName: true } });
  const byKey = new Map(real.map((t) => [creditKey(t.artistName, t.title), t.id]));
  let merged = 0;
  for (const s of synthetic) {
    const target = byKey.get(creditKey(s.artistName, s.title));
    if (!target) continue;
    const stats = await db.trackStat.findMany({ where: { trackId: s.id } });
    await db.$transaction([
      ...stats.map((st) =>
        db.trackStat.upsert({
          where: { trackId_date: { trackId: target, date: st.date } },
          create: { ...st, trackId: target },
          update: {},
        }),
      ),
      db.track.delete({ where: { id: s.id } }),
    ]);
    merged++;
  }
  return merged;
}

/** Store one parsed page. Returns the data date used and the number of rows written. */
export async function storeParsed(db: PrismaClient, p: Parsed): Promise<{ date: string; rows: number }> {
  const entities = new EntityWriter();
  const ops: Op[] = [];

  switch (p.kind) {
    case "songs": {
      const date = p.date ?? (await referenceDate(db));
      await linkSongRows(db, p.rows);
      const seen = new Set<string>();
      for (const r of p.rows) {
        if (seen.has(r.trackId)) continue;
        seen.add(r.trackId);
        entities.track(r);
        const data = { totalStreams: r.totalStreams, dailyStreams: r.dailyStreams };
        ops.push(
          db.trackStat.upsert({
            where: { trackId_date: { trackId: r.trackId, date } },
            create: { trackId: r.trackId, date, ...data },
            update: data,
          }),
        );
      }
      await entities.flush(db);
      await runBatched(db, ops);
      return { date, rows: p.rows.length };
    }
    case "artists": {
      const date = p.date ?? (await referenceDate(db));
      for (const r of p.rows) {
        entities.artist(r.artist.id, r.artist.name);
        const data = {
          totalStreams: r.totalStreams,
          dailyStreams: r.dailyStreams,
          leadStreams: r.leadStreams,
          soloStreams: r.soloStreams,
          featureStreams: r.featureStreams,
        };
        ops.push(
          db.artistStat.upsert({
            where: { artistId_date: { artistId: r.artist.id, date } },
            create: { artistId: r.artist.id, date, ...data },
            update: data,
          }),
        );
      }
      await entities.flush(db);
      await runBatched(db, ops);
      return { date, rows: p.rows.length };
    }
    case "listeners": {
      const date = p.date ?? (await referenceDate(db));
      for (const r of p.rows) {
        entities.artist(r.artist.id, r.artist.name);
        const data = {
          rank: r.rank,
          listeners: r.listeners,
          dailyChange: r.dailyChange,
          peakRank: r.peakRank,
          peakListeners: r.peakListeners,
        };
        ops.push(
          db.listenerStat.upsert({
            where: { artistId_date: { artistId: r.artist.id, date } },
            create: { artistId: r.artist.id, date, ...data },
            update: data,
          }),
        );
      }
      await entities.flush(db);
      await runBatched(db, ops);
      return { date, rows: p.rows.length };
    }
    case "chart": {
      const date = p.date ?? utcDate(1);
      const { country, chartType } = p;
      for (const r of p.rows) entities.track(r);
      await entities.flush(db);
      // Replace the whole chart for that date so corrected re-scrapes don't leave stale rows.
      ops.push(db.chartEntry.deleteMany({ where: { country, chartType, chartDate: date } }));
      // A track can (rarely) appear twice on one page; keep its best position.
      const seen = new Set<string>();
      for (const r of p.rows) {
        if (seen.has(r.trackId)) continue;
        seen.add(r.trackId);
        ops.push(
          db.chartEntry.create({
            data: {
              country,
              chartType,
              chartDate: date,
              position: r.position,
              positionChange: r.positionChange,
              trackId: r.trackId,
              artistName: r.artistName,
              title: r.title,
              chartRuns: r.chartRuns,
              peak: r.peak,
              timesAtPeak: r.timesAtPeak,
              streams: r.streams,
              streamsChange: r.streamsChange,
              sevenDay: r.sevenDay,
              sevenDayChange: r.sevenDayChange,
              totalStreams: r.totalStreams,
            },
          }),
        );
      }
      // One transaction so readers never see a half-written chart.
      await db.$transaction(ops);
      return { date, rows: p.rows.length };
    }
    case "chartTotals": {
      const date = p.date ?? utcDate(0);
      const { country, chartType } = p;
      for (const r of p.rows) entities.track(r);
      await entities.flush(db);
      for (const r of p.rows) {
        const data = {
          date,
          artistName: r.artistName,
          title: r.title,
          chartRuns: r.chartRuns,
          top10Runs: r.top10Runs,
          peak: r.peak,
          timesAtPeak: r.timesAtPeak,
          peakStreams: r.peakStreams,
          totalStreams: r.totalStreams,
        };
        ops.push(
          db.chartTotal.upsert({
            where: { country_chartType_trackId: { country, chartType, trackId: r.trackId } },
            create: { country, chartType, trackId: r.trackId, ...data },
            update: data,
          }),
        );
      }
      await runBatched(db, ops);
      return { date, rows: p.rows.length };
    }
  }
}

