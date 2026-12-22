import type { Prisma, PrismaClient } from "@prisma/client";
import { baseTitleKey, nameKey } from "@/lib/text";
import { utcDate } from "./parse";
import type { Credit, Parsed } from "./sources";

type Op = Prisma.PrismaPromise<unknown>;

/** Runs Prisma operations in batched transactions (keeps database round-trips low). */
async function runBatched(db: PrismaClient, ops: Op[], size = 400) {
  for (let i = 0; i < ops.length; i += size) {
    await db.$transaction(ops.slice(i, i + size));
  }
}

/** Splits a list into slices of at most `size` items (keeps queries under parameter limits). */
function chunks<T>(items: T[], size = 1000): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Collects artist / track writes once per scrape run, so shared entities are
 * written only once. New rows are bulk-inserted and only rows whose names
 * changed are updated: a totals page lists ~12,000 tracks that are almost all
 * known already, and one upsert per row is slow over a network connection.
 */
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
    // Artists
    const artistIds = [...this.artists.keys()];
    const knownArtists = new Map<string, string>();
    for (const ids of chunks(artistIds)) {
      for (const a of await db.artist.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) {
        knownArtists.set(a.id, a.name);
      }
    }
    const newArtists = artistIds
      .filter((id) => !knownArtists.has(id))
      .map((id) => ({ id, name: this.artists.get(id)!, nameKey: nameKey(this.artists.get(id)!) }));
    for (const data of chunks(newArtists)) await db.artist.createMany({ data, skipDuplicates: true });
    await runBatched(
      db,
      artistIds
        .filter((id) => knownArtists.has(id) && knownArtists.get(id) !== this.artists.get(id))
        .map((id) => {
          const name = this.artists.get(id)!;
          return db.artist.update({ where: { id }, data: { name, nameKey: nameKey(name) } });
        }),
    );

    // Tracks
    const credits = [...this.tracks.values()];
    const knownTracks = new Map<string, { title: string; artistName: string }>();
    for (const ids of chunks(credits.map((c) => c.trackId))) {
      for (const t of await db.track.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, artistName: true } })) {
        knownTracks.set(t.id, t);
      }
    }
    const newTracks = credits
      .filter((c) => !knownTracks.has(c.trackId))
      .map((c) => ({ id: c.trackId, title: c.title, titleKey: nameKey(c.title), artistName: c.artistName }));
    for (const data of chunks(newTracks)) await db.track.createMany({ data, skipDuplicates: true });
    await runBatched(
      db,
      credits
        .filter((c) => {
          const k = knownTracks.get(c.trackId);
          return k && (k.title !== c.title || k.artistName !== c.artistName);
        })
        .map((c) =>
          db.track.update({
            where: { id: c.trackId },
            data: { title: c.title, titleKey: nameKey(c.title), artistName: c.artistName },
          }),
        ),
    );

    // Credits (track ↔ artist links)
    const links = credits.flatMap((c) => c.artists.map((a, position) => ({ trackId: c.trackId, artistId: a.id, position })));
    const knownLinks = new Map<string, number>();
    for (const ids of chunks([...new Set(links.map((l) => l.trackId))])) {
      for (const l of await db.trackArtist.findMany({ where: { trackId: { in: ids } } })) {
        knownLinks.set(`${l.trackId}|${l.artistId}`, l.position);
      }
    }
    const newLinks = links.filter((l) => !knownLinks.has(`${l.trackId}|${l.artistId}`));
    for (const data of chunks(newLinks)) await db.trackArtist.createMany({ data, skipDuplicates: true });
    await runBatched(
      db,
      links
        .filter((l) => {
          const pos = knownLinks.get(`${l.trackId}|${l.artistId}`);
          return pos !== undefined && pos !== l.position;
        })
        .map((l) =>
          db.trackArtist.update({
            where: { trackId_artistId: { trackId: l.trackId, artistId: l.artistId } },
            data: { position: l.position },
          }),
        ),
    );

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
    const [stats, release, yearly] = await Promise.all([
      db.trackStat.findMany({ where: { trackId: s.id } }),
      db.songRelease.findUnique({ where: { trackId: s.id } }),
      db.yearlyStreams.findMany({ where: { trackId: s.id } }),
    ]);
    await db.$transaction([
      ...stats.map((st) =>
        db.trackStat.upsert({
          where: { trackId_date: { trackId: target, date: st.date } },
          create: { ...st, trackId: target },
          update: {},
        }),
      ),
      ...yearly.map((y) =>
        db.yearlyStreams.upsert({
          where: { trackId_year: { trackId: target, year: y.year } },
          create: { ...y, trackId: target },
          update: {},
        }),
      ),
      ...(release
        ? [
            db.songRelease.upsert({
              where: { trackId: target },
              create: { ...release, trackId: target },
              update: {},
            }),
          ]
        : []),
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
      const stats: Prisma.TrackStatCreateManyInput[] = [];
      for (const r of p.rows) {
        if (seen.has(r.trackId)) continue;
        seen.add(r.trackId);
        entities.track(r);
        stats.push({ trackId: r.trackId, date, totalStreams: r.totalStreams, dailyStreams: r.dailyStreams });
      }
      await entities.flush(db);
      await db.$transaction([
        db.trackStat.deleteMany({ where: { date } }),
        ...chunks(stats).map((data) => db.trackStat.createMany({ data })),
      ]);
      return { date, rows: p.rows.length };
    }
    case "artists": {
      const date = p.date ?? (await referenceDate(db));
      const stats = new Map<string, Prisma.ArtistStatCreateManyInput>();
      for (const r of p.rows) {
        entities.artist(r.artist.id, r.artist.name);
        if (stats.has(r.artist.id)) continue;
        stats.set(r.artist.id, {
          artistId: r.artist.id,
          date,
          totalStreams: r.totalStreams,
          dailyStreams: r.dailyStreams,
          leadStreams: r.leadStreams,
          soloStreams: r.soloStreams,
          featureStreams: r.featureStreams,
        });
      }
      await entities.flush(db);
      await db.$transaction([
        db.artistStat.deleteMany({ where: { date } }),
        ...chunks([...stats.values()]).map((data) => db.artistStat.createMany({ data })),
      ]);
      return { date, rows: p.rows.length };
    }
    case "listeners": {
      const date = p.date ?? (await referenceDate(db));
      const stats = new Map<string, Prisma.ListenerStatCreateManyInput>();
      for (const r of p.rows) {
        entities.artist(r.artist.id, r.artist.name);
        if (stats.has(r.artist.id)) continue;
        stats.set(r.artist.id, {
          artistId: r.artist.id,
          date,
          rank: r.rank,
          listeners: r.listeners,
          dailyChange: r.dailyChange,
          peakRank: r.peakRank,
          peakListeners: r.peakListeners,
        });
      }
      await entities.flush(db);
      await db.$transaction([
        db.listenerStat.deleteMany({ where: { date } }),
        ...chunks([...stats.values()]).map((data) => db.listenerStat.createMany({ data })),
      ]);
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
      const entries: Prisma.ChartEntryCreateManyInput[] = [];
      for (const r of p.rows) {
        if (seen.has(r.trackId)) continue;
        seen.add(r.trackId);
        entries.push({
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
        });
      }
      ops.push(db.chartEntry.createMany({ data: entries }));
      // One transaction so readers never see a half-written chart.
      await db.$transaction(ops);
      return { date, rows: p.rows.length };
    }
    case "releases": {
      const date = p.date ?? (await referenceDate(db));
      const { yearFrom, yearTo } = p;
      await linkSongRows(db, p.rows);
      const releases = new Map<string, Prisma.SongReleaseCreateManyInput>();
      for (const r of p.rows) {
        if (releases.has(r.trackId)) continue;
        entities.track(r);
        releases.set(r.trackId, { trackId: r.trackId, yearFrom, yearTo, date, totalStreams: r.totalStreams, dailyStreams: r.dailyStreams });
      }
      await entities.flush(db);
      // A song is listed under one release period; skipDuplicates guards against kworb listing it twice.
      await db.$transaction([
        db.songRelease.deleteMany({ where: { yearFrom, yearTo } }),
        ...chunks([...releases.values()]).map((data) => db.songRelease.createMany({ data, skipDuplicates: true })),
      ]);
      return { date, rows: p.rows.length };
    }
    case "albums": {
      const date = p.date ?? (await referenceDate(db));
      const albums = new Map<string, Prisma.AlbumCreateManyInput>();
      for (const r of p.rows) {
        const id = `${nameKey(r.artistName)}|${nameKey(r.title)}`;
        if (albums.has(id)) continue;
        albums.set(id, { id, date, ...r });
      }
      await db.$transaction([db.album.deleteMany({}), db.album.createMany({ data: [...albums.values()] })]);
      return { date, rows: p.rows.length };
    }
    case "chartTotals": {
      const date = p.date ?? utcDate(0);
      const { country, chartType } = p;
      for (const r of p.rows) entities.track(r);
      await entities.flush(db);
      // The page lists every track that ever charted, so it replaces the stored set.
      const totals = new Map<string, Prisma.ChartTotalCreateManyInput>();
      for (const r of p.rows) {
        if (totals.has(r.trackId)) continue;
        totals.set(r.trackId, {
          country,
          chartType,
          trackId: r.trackId,
          date,
          artistName: r.artistName,
          title: r.title,
          chartRuns: r.chartRuns,
          top10Runs: r.top10Runs,
          peak: r.peak,
          timesAtPeak: r.timesAtPeak,
          peakStreams: r.peakStreams,
          totalStreams: r.totalStreams,
        });
      }
      await db.$transaction([
        db.chartTotal.deleteMany({ where: { country, chartType } }),
        ...chunks([...totals.values()]).map((data) => db.chartTotal.createMany({ data })),
      ]);
      return { date, rows: p.rows.length };
    }
  }
}


/**
 * Deletes dated history older than HISTORY_DAYS (default 45; 0 keeps everything),
 * measured from the newest data date. Each day of history takes ~4-5 MB, so this
 * keeps a free-tier database (e.g. Neon's 0.5 GB) from filling up. Latest values
 * and all-time chart totals are never removed. Returns the number of rows deleted.
 */
export async function pruneHistory(db: PrismaClient): Promise<number> {
  const days = Number(process.env.HISTORY_DAYS ?? 45);
  if (!Number.isFinite(days) || days <= 0) return 0;
  const latest = await referenceDate(db);
  const cutoff = new Date(`${latest}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - days);
  const before = cutoff.toISOString().slice(0, 10);
  const results = await db.$transaction([
    db.chartEntry.deleteMany({ where: { chartDate: { lt: before } } }),
    db.trackStat.deleteMany({ where: { date: { lt: before } } }),
    db.artistStat.deleteMany({ where: { date: { lt: before } } }),
    db.listenerStat.deleteMany({ where: { date: { lt: before } } }),
    db.scrapeRun.deleteMany({ where: { startedAt: { lt: cutoff } } }),
  ]);
  return results.reduce((n, r) => n + r.count, 0);
}

/**
 * kworb's year lists sometimes file one recording under two years (e.g. a 2021
 * hit re-dated by a 2026 re-release, credited to a different artist). Rows with
 * the same base title and exactly the same stream count are the same recording:
 * keep the earliest release period. Returns the number of rows removed.
 */
export async function dedupeReleases(db: PrismaClient): Promise<number> {
  const rows = await db.songRelease.findMany({
    select: { trackId: true, yearFrom: true, totalStreams: true, track: { select: { title: true } } },
  });
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${baseTitleKey(r.track.title)}|${r.totalStreams}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const remove: string[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => a.yearFrom - b.yearFrom);
    remove.push(...g.slice(1).filter((r) => r.yearFrom !== g[0].yearFrom).map((r) => r.trackId));
  }
  for (const ids of chunks(remove)) await db.songRelease.deleteMany({ where: { trackId: { in: ids } } });
  return remove.length;
}

/**
 * Count streams per calendar year (kworb publishes no yearly totals). For the
 * newest data date D in year Y, each song's Y row is
 *   streams = total at D − total at the start of Y,
 * where the start is the song's last total of Y−1 (or, for a song released in
 * Y while Y−1 was tracked, zero; otherwise its first total seen in Y).
 * Subtracting totals means a missed day loses nothing. Safe to run repeatedly.
 * Returns the number of songs counted for Y.
 */
export async function updateYearlyStreams(db: PrismaClient): Promise<number> {
  const [relAgg, statAgg] = await Promise.all([
    db.songRelease.aggregate({ _max: { date: true } }),
    db.trackStat.aggregate({ _max: { date: true } }),
  ]);
  const date = [relAgg._max.date, statAgg._max.date].filter(Boolean).sort().at(-1);
  if (!date) return 0;
  const year = Number(date.slice(0, 4));

  // All-time totals on that date, from both kworb lists.
  const [stats, releases] = await Promise.all([
    db.trackStat.findMany({ where: { date }, select: { trackId: true, totalStreams: true } }),
    db.songRelease.findMany({ where: { date }, select: { trackId: true, totalStreams: true, yearFrom: true, yearTo: true } }),
  ]);
  const totals = new Map<string, number>();
  for (const r of stats) totals.set(r.trackId, r.totalStreams);
  const releasedThisYear = new Set<string>();
  for (const r of releases) {
    totals.set(r.trackId, r.totalStreams);
    if (r.yearFrom === year && r.yearTo === year) releasedThisYear.add(r.trackId);
  }

  // One recording can sit under two IDs when kworb credits it differently on
  // two pages; identical title and total means the same song. Keep one.
  const titles = new Map<string, string>();
  for (const ids of chunks([...totals.keys()])) {
    for (const t of await db.track.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } })) titles.set(t.id, t.title);
  }
  const withRelease = new Set(releases.map((r) => r.trackId));
  const keep = new Map<string, string>();
  for (const id of totals.keys()) {
    const k = `${baseTitleKey(titles.get(id) ?? id)}|${totals.get(id)}`;
    const cur = keep.get(k);
    if (!cur || (withRelease.has(id) && !withRelease.has(cur))) keep.set(k, id);
  }
  const counted = new Set(keep.values());

  const [current, previous] = await Promise.all([
    db.yearlyStreams.findMany({ where: { year } }),
    db.yearlyStreams.findMany({ where: { year: year - 1 }, select: { trackId: true, endDate: true, endTotal: true } }),
  ]);
  const prevByTrack = new Map(previous.map((p) => [p.trackId, p]));
  const fullYear = previous.length > 0;
  const rows = new Map<string, Prisma.YearlyStreamsCreateManyInput>(current.map((c) => [c.trackId, c]));

  for (const id of counted) {
    const total = totals.get(id)!;
    const existing = rows.get(id);
    if (existing) {
      if (date < existing.endDate) continue;
      existing.endDate = date;
      existing.endTotal = total;
      existing.streams = Math.max(0, total - existing.startTotal);
      continue;
    }
    const prev = prevByTrack.get(id);
    const start = prev
      ? { startDate: prev.endDate, startTotal: prev.endTotal, fromRelease: false }
      : fullYear && releasedThisYear.has(id)
        ? { startDate: `${year}-01-01`, startTotal: 0, fromRelease: true }
        : { startDate: date, startTotal: total, fromRelease: false };
    rows.set(id, { trackId: id, year, ...start, endDate: date, endTotal: total, streams: Math.max(0, total - start.startTotal) });
  }

  // Rewrite the year in one transaction: far fewer round trips than one update per song.
  await db.$transaction([
    db.yearlyStreams.deleteMany({ where: { year } }),
    ...chunks([...rows.values()]).map((data) => db.yearlyStreams.createMany({ data })),
  ]);
  return rows.size;
}
