/**
 * Executes a QueryPlan against the database and composes a grounded answer.
 * Every number in an answer comes from a row read here.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { countryName, marketPhrase } from "@/lib/countries";
import { fmtCompact, fmtDate, fmtInt, fmtPct, fmtSigned, ordinal } from "@/lib/format";
import { nameKey } from "@/lib/text";
import type { QueryPlan } from "./plan";
import { artistSongs } from "./artist-songs";
import { findArtists, findTracks, type ArtistMatch, type TrackMatch } from "./resolve";
import type { Answer, Cell, ChartSpec, Column, EntityRef, Source } from "./types";

type Partial_ = Omit<Answer, "question" | "plan" | "parser">;

const KWORB = "https://kworb.net/spotify/";
const SRC = {
  songs: { label: "kworb.net — Spotify most streamed songs", url: `${KWORB}songs.html` },
  artists: { label: "kworb.net — Spotify artist totals", url: `${KWORB}artists.html` },
  listeners: { label: "kworb.net — Spotify monthly listeners", url: `${KWORB}listeners.html` },
  chart: (c: string, t: string): Source => ({
    label: `kworb.net — Spotify ${t} chart (${countryName(c)})`,
    url: `${KWORB}country/${c}_${t}.html`,
  }),
  totals: (c: string, t: string): Source => ({
    label: `kworb.net — Spotify ${t} chart totals (${countryName(c)})`,
    url: `${KWORB}country/${c}_${t}_totals.html`,
  }),
  track: (id: string): Source => ({ label: "kworb.net — track page", url: `${KWORB}track/${id}.html` }),
  albums: { label: "kworb.net — Spotify most streamed albums", url: `${KWORB}albums.html` },
  released: (from: number, to: number): Source => {
    const slug = from <= 1900 ? "1950" : String(from);
    return { label: `kworb.net — most streamed songs released ${releaseLabel(from, to)}`, url: `${KWORB}songs_${slug}.html` };
  },
  artist: (id: string): Source => ({ label: "kworb.net — artist page", url: `${KWORB}artist/${id}_songs.html` }),
};

const MATCH_THRESHOLD = 0.62;
const ARTIST_PRECISION = "kworb publishes artist totals in millions (to one decimal) and artist daily streams to the nearest thousand.";

function base(): Partial_ {
  return { status: "ok", headline: "", details: [], assumptions: [], footnotes: [], sources: [], asOf: null, suggestions: [] };
}

const trackRef = (id: string, title: string, artistName: string): EntityRef => ({ kind: "track", id, label: title, sub: artistName });
const artistRef = (id: string, name: string): EntityRef => ({ kind: "artist", id, label: name });
const b = (s: string | number) => `**${s}**`;

function chartName(country: string, type: string) {
  return `${country === "global" ? "global" : countryName(country)} ${type} chart`;
}

// ---------------------------------------------------------------------------
// Date resolution

type DatedModel = "trackStat" | "artistStat" | "listenerStat";

async function datesFor(model: DatedModel): Promise<string[]> {
  const rows =
    model === "trackStat"
      ? await prisma.trackStat.findMany({ distinct: ["date"], select: { date: true }, orderBy: { date: "desc" }, take: 400 })
      : model === "artistStat"
        ? await prisma.artistStat.findMany({ distinct: ["date"], select: { date: true }, orderBy: { date: "desc" }, take: 400 })
        : await prisma.listenerStat.findMany({ distinct: ["date"], select: { date: true }, orderBy: { date: "desc" }, take: 400 });
  return rows.map((r) => r.date);
}

async function chartDates(country: string, chartType: string): Promise<string[]> {
  const rows = await prisma.chartEntry.findMany({
    where: { country, chartType },
    distinct: ["chartDate"],
    select: { chartDate: true },
    orderBy: { chartDate: "desc" },
    take: 400,
  });
  return rows.map((r) => r.chartDate);
}

/** Pick the snapshot date for a plan's date ("latest", "previous" or YYYY-MM-DD), noting substitutions. */
function pickDate(dates: string[], wanted: string, out: Partial_): string | null {
  if (!dates.length) return null;
  if (wanted === "latest") return dates[0];
  if (wanted === "previous") {
    if (dates.length > 1) return dates[1];
    out.assumptions.push(`Only one snapshot is stored so far, so this uses ${fmtDate(dates[0])}.`);
    return dates[0];
  }
  if (dates.includes(wanted)) return wanted;
  const earlier = dates.find((d) => d <= wanted);
  const pick = earlier ?? dates[dates.length - 1];
  out.assumptions.push(`No data is stored for ${fmtDate(wanted)}; showing the closest available date, ${fmtDate(pick)}.`);
  return pick;
}

/** A date roughly `days` before `date` among stored snapshot dates (closest on or before). */
function dateBefore(dates: string[], date: string, days: number): string | null {
  const target = new Date(Date.parse(date) - days * 86_400_000).toISOString().slice(0, 10);
  return dates.find((d) => d <= target) ?? null;
}

// ---------------------------------------------------------------------------
// Entity helpers

async function resolveArtist(name: string, out: Partial_): Promise<ArtistMatch | null> {
  const m = await findArtists(name, 3);
  if (!m.length || m[0].score < MATCH_THRESHOLD) return null;
  if (m[0].item.name.toLowerCase() !== name.toLowerCase()) {
    out.assumptions.push(`Matched “${name}” to the artist ${m[0].item.name}.`);
  }
  return m[0].item;
}

async function resolveTrack(title: string, artist: string | null, out: Partial_): Promise<TrackMatch | null> {
  const m = await findTracks(title, artist, 3);
  if (!m.length || m[0].score < MATCH_THRESHOLD) return null;
  const t = m[0].item;
  const close = !artist && m.length > 1 && m[1].item.artistName !== t.artistName && m[1].item.key === t.key;
  if (t.title.toLowerCase() !== title.toLowerCase() || close) {
    out.assumptions.push(`Matched “${title}${artist ? ` by ${artist}` : ""}” to ${t.title} by ${t.artistName}.`);
  }
  return t;
}

async function artistTrackIds(artistId: string): Promise<string[]> {
  const rows = await prisma.trackArtist.findMany({ where: { artistId }, select: { trackId: true } });
  return rows.map((r) => r.trackId);
}

// ---------------------------------------------------------------------------
// Columns

const COL = {
  rank: (label = "#", hint?: string): Column => ({ key: "rank", label, format: "rank", hint }),
  track: (): Column => ({ key: "track", label: "Song", format: "entity" }),
  artist: (): Column => ({ key: "artist", label: "Artist", format: "entity" }),
  total: (date: string): Column => ({
    key: "total",
    label: "All-time streams",
    format: "int",
    hint: `Total Spotify streams as published by kworb.net for ${fmtDate(date)}.`,
  }),
  daily: (date: string): Column => ({
    key: "daily",
    label: "Daily",
    format: "int",
    hint: `Streams on ${fmtDate(date)} — the most recent day kworb has published.`,
  }),
};

// ---------------------------------------------------------------------------
// Intents

async function topTracks(plan: QueryPlan): Promise<Partial_> {
  if (plan.filters.streamYear != null && plan.metric !== "release_year") return topTracksByYear(plan, plan.filters.streamYear);
  if (plan.metric === "release_year" || plan.filters.releasedFrom != null || plan.filters.releasedTo != null) {
    return topTracksByRelease(plan);
  }
  const out = base();
  const metric = plan.metric === "daily_streams" ? "daily_streams" : "total_streams";

  // Without an artist filter, "most streamed songs today" is best answered by the global daily chart,
  // which covers every song (kworb's all-time list only includes the biggest catalogue songs).
  if (metric === "daily_streams" && !plan.filters.artist) {
    const r = await chart({ ...plan, intent: "chart", country: "global", chartType: "daily", metric: "chart_streams" });
    r.assumptions.unshift("Ranked by the global daily chart, which lists the most-streamed songs of the day.");
    return r;
  }

  const dates = await datesFor("trackStat");
  const date = pickDate(dates, plan.date, out);
  if (!date) return noData(out, "the all-time songs list");
  out.asOf = date;
  out.sources.push(SRC.songs);

  const where: Prisma.TrackStatWhereInput = { date };
  let artist: ArtistMatch | null = null;
  if (plan.filters.artist) {
    artist = await resolveArtist(plan.filters.artist, out);
    if (!artist) return notFound(out, `I couldn't find an artist called “${plan.filters.artist}” in the data.`);
    if (date === dates[0]) return topTracksByArtist(plan, artist, date, out);
    where.trackId = { in: await artistTrackIds(artist.id) };
  }
  if (plan.filters.minStreams != null) where.totalStreams = { gte: plan.filters.minStreams };
  if (plan.filters.maxStreams != null) where.totalStreams = { ...(where.totalStreams as object), lte: plan.filters.maxStreams };

  const orderBy: Prisma.TrackStatOrderByWithRelationInput =
    metric === "daily_streams" ? { dailyStreams: plan.order } : { totalStreams: plan.order };
  const rows = await prisma.trackStat.findMany({ where, orderBy, take: plan.limit, include: { track: true } });
  if (!rows.length) {
    return notFound(out, artist ? `None of ${artist.name}'s songs are in kworb's all-time most-streamed list yet.` : "No songs match that.");
  }

  // Overall all-time rank for each row.
  const totals = (await prisma.trackStat.findMany({ where: { date }, select: { totalStreams: true } })).map((r) => r.totalStreams);
  const ranks = rows.map((r) => totals.filter((t) => t > r.totalStreams).length + 1);

  const top = rows[0];
  const what = metric === "daily_streams" ? "daily streams" : "all-time streams";
  if (artist) {
    out.headline =
      plan.singular || plan.limit === 1
        ? `${artist.name}'s most-streamed song on Spotify is ${b(top.track.title)} with ${b(fmtInt(top.totalStreams))} streams${top.dailyStreams ? `, adding ${b(fmtInt(top.dailyStreams))} on ${fmtDate(date)}` : ""}.`
        : `Here are ${artist.name}'s top ${rows.length} songs by ${what}. ${b(top.track.title)} leads with ${b(fmtInt(metric === "daily_streams" ? top.dailyStreams : top.totalStreams))}.`;
  } else if (plan.order === "asc") {
    out.headline = `These are the songs at the bottom of kworb's all-time list (as filtered), led by ${b(top.track.title)} by ${top.track.artistName} with ${b(fmtInt(top.totalStreams))} streams.`;
  } else if (plan.singular) {
    out.headline = `${b(top.track.title)} by ${top.track.artistName} is the most-streamed song of all time on Spotify, with ${b(fmtInt(top.totalStreams))} streams${top.dailyStreams ? `. It's still adding about ${b(fmtCompact(top.dailyStreams))} a day` : ""}.`;
  } else {
    out.headline = `The ${rows.length} most-streamed songs on Spotify${plan.filters.minStreams ? ` with over ${fmtCompact(plan.filters.minStreams)} streams` : ""}. ${b(top.track.title)} by ${top.track.artistName} leads with ${b(fmtInt(top.totalStreams))}.`;
  }

  out.table = {
    columns: [COL.rank("All-time #", "Position in kworb's all-time most-streamed songs list."), COL.track(), COL.total(date), COL.daily(date)],
    rows: rows.map((r, i) => ({
      rank: ranks[i],
      track: trackRef(r.trackId, r.track.title, r.track.artistName),
      total: r.totalStreams,
      daily: r.dailyStreams,
    })),
  };
  out.chart = barChart(
    metric === "daily_streams" ? "Daily streams" : "All-time streams",
    rows.slice(0, 15).map((r) => ({ name: r.track.title, value: metric === "daily_streams" ? r.dailyStreams : r.totalStreams })),
  );
  out.footnotes.push(
    "kworb's all-time list covers Spotify's most-streamed catalogue songs; it is not every song on Spotify.",
  );
  out.suggestions = [
    `How many streams does ${top.track.title} have?`,
    artist ? `Show ${artist.name}'s monthly listeners over time` : "Which song gets the most daily streams right now?",
    artist ? `How many songs does ${artist.name} have on the global chart?` : "How many songs have over 3 billion streams?",
  ];
  return out;
}

/** An artist's songs, ranked from every list kworb publishes (its all-time list alone stops at 2,500 songs). */
async function topTracksByArtist(plan: QueryPlan, artist: ArtistMatch, listDate: string, out: Partial_): Promise<Partial_> {
  const daily = plan.metric === "daily_streams";
  const { minStreams, maxStreams } = plan.filters;
  const value = (s: { total: number; daily: number | null }) => (daily ? s.daily : s.total);
  const found = await artistSongs(artist.id);
  const date = found.date ?? listDate;
  out.asOf = date;
  const all = found.songs
    .filter((s) => (minStreams == null || s.total >= minStreams) && (maxStreams == null || s.total <= maxStreams) && value(s) != null)
    .sort((x, y) => (plan.order === "asc" ? value(x)! - value(y)! : value(y)! - value(x)!));
  const rows = all.slice(0, plan.limit);
  if (!rows.length) return notFound(out, `None of ${artist.name}'s songs are in kworb's most-streamed lists${minStreams != null || maxStreams != null ? " with that many streams" : " yet"}.`);
  if (rows.some((r) => r.release)) {
    out.sources.push(...dedupeSources(rows.flatMap((r) => (r.release ? [SRC.released(r.release.from, r.release.to)] : []))).slice(0, 4));
  }
  if (!rows.some((r) => r.allTime)) out.sources = out.sources.filter((s) => s.url !== SRC.songs.url);

  const top = rows[0];
  const what = daily ? "daily streams" : "all-time streams";
  out.headline =
    plan.order === "asc"
      ? `${artist.name}'s ${rows.length === 1 ? "song" : `${rows.length} songs`} with the fewest ${what} in kworb's lists, starting with ${b(top.title)} at ${b(fmtInt(value(top)))}.`
      : plan.singular || rows.length === 1
        ? daily
          ? `${artist.name}'s most-streamed song right now is ${b(top.title)}, with ${b(fmtInt(top.daily))} streams on ${fmtDate(date)}.`
          : `${artist.name}'s most-streamed song on Spotify is ${b(top.title)} with ${b(fmtInt(top.total))} streams${top.daily ? `, adding ${b(fmtInt(top.daily))} on ${fmtDate(date)}` : ""}.`
        : `Here are ${artist.name}'s top ${rows.length} songs by ${what}. ${b(top.title)} leads with ${b(fmtInt(value(top)))}.`;
  if (all.length > rows.length) out.details.push(`${artist.name} has ${fmtInt(all.length)} songs in kworb's lists; showing ${rows.length}.`);
  // Each release-year list stops at 1,000 songs, so an artist's smaller songs can be missing.
  if (!daily && plan.order === "desc" && (plan.singular ? top : rows.at(-1)!).total < found.completeAbove) {
    out.assumptions.push(
      `kworb's lists can leave out songs with fewer than about ${fmtCompact(found.completeAbove, 0)} streams, so places below that are among the songs listed and could be slightly off.`,
    );
  }
  out.table = {
    columns: [
      COL.rank("#", `Place among ${artist.name}'s songs.`),
      COL.track(),
      COL.total(date),
      COL.daily(date),
      { key: "allTime", label: "All-time #", format: "rank", hint: "Position in kworb's all-time list, which stops at Spotify's top 2,500 songs." },
    ],
    rows: rows.map((r, i) => ({ rank: i + 1, track: trackRef(r.id, r.title, r.artistName), total: r.total, daily: r.daily, allTime: r.allTime })),
  };
  out.chart = barChart(daily ? "Daily streams" : "All-time streams", rows.slice(0, 15).map((r) => ({ name: r.title, value: value(r) })));
  out.footnotes.push("Covers kworb's all-time top songs and its lists by release year (songs with over 100 million streams), not every song on Spotify.");
  out.suggestions = [
    `How many streams does ${top.title} have?`,
    `Show ${artist.name}'s monthly listeners over time`,
    `How many songs does ${artist.name} have on the global chart?`,
  ];
  return out;
}

async function topArtists(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  if (plan.metric === "monthly_listeners") {
    const dates = await datesFor("listenerStat");
    const date = pickDate(dates, plan.date, out);
    if (!date) return noData(out, "monthly listeners");
    out.asOf = date;
    out.sources.push(SRC.listeners);
    const rows = await prisma.listenerStat.findMany({
      where: { date },
      orderBy: { listeners: plan.order },
      take: plan.limit,
      include: { artist: true },
    });
    const top = rows[0];
    out.headline = plan.singular
      ? `${b(top.artist.name)} has the most monthly listeners on Spotify right now, with ${b(fmtInt(top.listeners))}${top.dailyChange != null ? ` (${fmtSigned(top.dailyChange)} on the day)` : ""}.`
      : `The ${rows.length} artists with the most Spotify monthly listeners. ${b(top.artist.name)} leads with ${b(fmtInt(top.listeners))}.`;
    out.table = {
      columns: [
        COL.rank(),
        COL.artist(),
        { key: "listeners", label: "Monthly listeners", format: "int", hint: "Unique listeners over the last 28 days, as Spotify reports them." },
        { key: "change", label: "Daily +/-", format: "signed", hint: "Change in monthly listeners since the previous day." },
        { key: "peak", label: "Peak rank", format: "rank" },
        { key: "peakListeners", label: "Peak listeners", format: "int" },
      ],
      rows: rows.map((r, i) => ({
        rank: r.rank ?? i + 1,
        artist: artistRef(r.artistId, r.artist.name),
        listeners: r.listeners,
        change: r.dailyChange,
        peak: r.peakRank,
        peakListeners: r.peakListeners,
      })),
    };
    out.chart = barChart("Monthly listeners", rows.slice(0, 15).map((r) => ({ name: r.artist.name, value: r.listeners })));
    out.suggestions = [
      `Compare the monthly listeners of ${rows[0].artist.name} and ${rows[1]?.artist.name ?? "Drake"}`,
      "Which artists gained the most monthly listeners today?",
      `What are ${top.artist.name}'s most streamed songs?`,
    ];
    return out;
  }

  const metric = plan.metric === "daily_streams" ? "dailyStreams" : "totalStreams";
  const dates = await datesFor("artistStat");
  const date = pickDate(dates, plan.date, out);
  if (!date) return noData(out, "artist totals");
  out.asOf = date;
  out.sources.push(SRC.artists);
  const rows = await prisma.artistStat.findMany({
    where: { date, ...(metric === "dailyStreams" ? { dailyStreams: { not: null } } : {}) },
    orderBy: { [metric]: plan.order },
    take: plan.limit,
    include: { artist: true },
  });
  if (!rows.length) return noData(out, "artist totals");
  const top = rows[0];
  if (metric === "dailyStreams") {
    out.headline = plan.singular
      ? `${b(top.artist.name)} has the highest daily streams on Spotify right now: ${b(fmtInt(top.dailyStreams))} streams across all their songs on ${fmtDate(date)}.`
      : `The ${rows.length} artists with the most daily Spotify streams (${fmtDate(date)}). ${b(top.artist.name)} leads with ${b(fmtInt(top.dailyStreams))}.`;
  } else {
    out.headline = plan.singular
      ? `${b(top.artist.name)} is the most-streamed artist on Spotify, with ${b(fmtInt(top.totalStreams))} total streams.`
      : `The ${rows.length} most-streamed artists on Spotify. ${b(top.artist.name)} leads with ${b(fmtInt(top.totalStreams))} total streams.`;
  }
  out.table = {
    columns: [
      COL.rank(),
      COL.artist(),
      { key: "total", label: "Total streams", format: "int", hint: "All streams of every song the artist is credited on (lead, solo and features)." },
      { key: "daily", label: "Daily", format: "int", hint: `Streams across all their songs on ${fmtDate(date)}.` },
      { key: "lead", label: "As lead", format: "compact", hint: "Streams of songs where they are the lead artist." },
      { key: "feature", label: "As feature", format: "compact", hint: "Streams of songs where they are featured." },
    ],
    rows: rows.map((r, i) => ({
      rank: i + 1,
      artist: artistRef(r.artistId, r.artist.name),
      total: r.totalStreams,
      daily: r.dailyStreams,
      lead: r.leadStreams,
      feature: r.featureStreams,
    })),
  };
  out.chart = barChart(
    metric === "dailyStreams" ? "Daily streams" : "Total streams",
    rows.slice(0, 15).map((r) => ({ name: r.artist.name, value: r[metric] })),
  );
  out.footnotes.push("Artist totals include every song an artist is credited on, so collaborations count for each credited artist.");
  out.footnotes.push(ARTIST_PRECISION);
  out.suggestions = [
    `What are ${top.artist.name}'s most streamed songs?`,
    `Compare ${top.artist.name} and ${rows[1]?.artist.name ?? "Drake"}`,
    "Artist with the most monthly listeners right now",
  ];
  return out;
}

async function chart(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const { country, chartType } = plan;
  const dates = await chartDates(country, chartType);
  const date = pickDate(dates, plan.date, out);
  if (!date) {
    const markets = await prisma.chartEntry.findMany({ distinct: ["country"], select: { country: true } });
    return notFound(
      out,
      `There's no ${chartType} chart stored for ${countryName(country)}. Markets available: ${markets.map((m) => countryName(m.country)).join(", ") || "none yet"}.`,
    );
  }
  out.asOf = date;
  out.sources.push(SRC.chart(country, chartType));

  const where: Prisma.ChartEntryWhereInput = { country, chartType, chartDate: date };
  let artist: ArtistMatch | null = null;
  if (plan.filters.artist) {
    artist = await resolveArtist(plan.filters.artist, out);
    if (!artist) return notFound(out, `I couldn't find an artist called “${plan.filters.artist}”.`);
    where.trackId = { in: await artistTrackIds(artist.id) };
  }
  if (plan.filters.positionMax) where.position = { lte: plan.filters.positionMax };
  if (plan.filters.newEntriesOnly) where.positionChange = { in: ["NEW", "RE", "new", "re"] };

  let rows = await prisma.chartEntry.findMany({ where, orderBy: { position: "asc" } });

  let enteredNote = "";
  if (plan.filters.enteredTopN) {
    const n = plan.filters.enteredTopN;
    const prevDate = dates[dates.indexOf(date) + 1];
    let prevPos = new Map<string, number>();
    if (prevDate) {
      const prev = await prisma.chartEntry.findMany({
        where: { country, chartType, chartDate: prevDate },
        select: { trackId: true, position: true },
      });
      prevPos = new Map(prev.map((p) => [p.trackId, p.position]));
      enteredNote = `compared with the chart for ${fmtDate(prevDate)}`;
    } else {
      enteredNote = "based on kworb's position-change column";
    }
    rows = rows.filter((r) => {
      if (r.position > n) return false;
      if (prevDate) {
        const p = prevPos.get(r.trackId);
        return p === undefined || p > n;
      }
      const change = (r.positionChange ?? "").toUpperCase();
      if (change === "NEW" || change === "RE") return true;
      const delta = Number(change.replace("+", ""));
      return Number.isFinite(delta) && delta > 0 && r.position + delta > n;
    });
  }
  const total = rows.length;
  rows = rows.slice(0, plan.limit);
  const where_ = `${chartName(country, chartType)}`;
  const period = chartType === "weekly" ? `the week ending ${fmtDate(date)}` : fmtDate(date);

  if (!rows.length) {
    out.status = "ok";
    out.headline = plan.filters.enteredTopN
      ? `No songs entered the top ${plan.filters.enteredTopN} of the ${where_} for ${period} (${enteredNote}).`
      : plan.filters.newEntriesOnly
        ? `There are no new entries on the ${where_} for ${period}.`
        : artist
          ? `${artist.name} has no songs on the ${where_} for ${period}.`
          : `The ${where_} for ${period} has no matching entries.`;
  } else if (plan.filters.enteredTopN) {
    const names = rows.slice(0, 5).map((r) => `${b(r.title)} by ${r.artistName} (#${r.position})`);
    out.headline = `${total} ${total === 1 ? "song" : "songs"} entered the top ${plan.filters.enteredTopN} of the ${where_} for ${period}: ${names.join(", ")}${total > 5 ? ", …" : ""}.`;
    out.details.push(`“Entered” means the song was outside the top ${plan.filters.enteredTopN} or not charting before, ${enteredNote}.`);
  } else if (plan.filters.newEntriesOnly) {
    const r = rows[0];
    out.headline = `${total} new ${total === 1 ? "entry" : "entries"} on the ${where_} for ${period}. The highest is ${b(r.title)} by ${r.artistName} at ${b(`#${r.position}`)}${r.streams ? ` with ${b(fmtInt(r.streams))} streams` : ""}.`;
  } else if (plan.singular || plan.limit === 1) {
    const r = rows[0];
    out.headline = `${b(r.title)} by ${r.artistName} is ${artist ? `${artist.name}'s highest entry, at ${b(`#${r.position}`)},` : b("#" + r.position)} on the ${where_} for ${period}${r.streams ? `, with ${b(fmtInt(r.streams))} streams` : ""}.`;
  } else {
    const r = rows[0];
    out.headline = artist
      ? `${artist.name} has ${b(total)} ${total === 1 ? "song" : "songs"} on the ${where_} for ${period}; the highest is ${b(r.title)} at #${r.position}.`
      : `Top ${rows.length} on the ${where_} for ${period}. ${b(r.title)} by ${r.artistName} is #1${r.streams ? ` with ${b(fmtInt(r.streams))} streams` : ""}.`;
  }

  const runsLabel = chartType === "weekly" ? "Wks" : "Days";
  const cols: Column[] = [
    COL.rank("Pos"),
    { key: "change", label: "+/-", format: "change", hint: "Position change since the previous chart. NEW = debut, RE = re-entry." },
    COL.track(),
    { key: "streams", label: chartType === "weekly" ? "Weekly streams" : "Streams", format: "int", hint: `Streams ${chartType === "weekly" ? "during" : "on"} ${period} ${marketPhrase(country)}.` },
    { key: "streamsChange", label: "Δ", format: "signed", hint: `Change in streams vs the previous ${chartType === "weekly" ? "week" : "day"}.` },
  ];
  if (chartType === "daily") cols.push({ key: "sevenDay", label: "7-day", format: "compact", hint: "Streams over the last 7 days." });
  cols.push(
    { key: "runs", label: runsLabel, format: "int", hint: `${chartType === "weekly" ? "Weeks" : "Days"} on this chart in total.` },
    { key: "peak", label: "Peak", format: "rank", hint: "Best position on this chart; (xN) = times at that peak." },
  );
  out.table = {
    columns: cols,
    rows: rows.map((r) => ({
      rank: r.position,
      change: r.positionChange,
      track: trackRef(r.trackId, r.title, r.artistName),
      streams: r.streams,
      streamsChange: r.streamsChange,
      sevenDay: r.sevenDay,
      runs: r.chartRuns,
      peak: r.peak != null ? `${r.peak}${r.timesAtPeak && r.timesAtPeak > 1 ? ` (x${r.timesAtPeak})` : ""}` : null,
    })),
  };
  if (rows.length > 1) {
    out.chart = barChart(chartType === "weekly" ? "Weekly streams" : "Streams", rows.slice(0, 15).map((r) => ({ name: r.title, value: r.streams })));
  }
  const first = rows[0];
  out.suggestions = [
    country === "global" ? "What about the US?" : "What about globally?",
    chartType === "daily" ? "Show the weekly chart instead" : "Show the daily chart instead",
    first ? `How many streams does ${first.title} have?` : "Which songs entered the global top 10 this week?",
  ];
  return out;
}

async function trackStats(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const wanted = plan.tracks.length ? plan.tracks : plan.artists.map((a) => ({ title: a, artist: null }));
  if (!wanted.length) return clarify(out, "Which song should I look up?");

  const dates = await datesFor("trackStat");
  const date = dates[0] ?? null;
  const results: { t: TrackMatch; stat: Awaited<ReturnType<typeof trackSummary>> }[] = [];
  // A lone name that is an artist ("How many streams does Drake have?") is an artist question,
  // unless a song title matches at least as well.
  if (wanted.length === 1 && !wanted[0].artist) {
    const [tm, am] = await Promise.all([findTracks(wanted[0].title, null, 1), findArtists(wanted[0].title, 1)]);
    if (am[0] && am[0].score >= MATCH_THRESHOLD && am[0].score > (tm[0]?.score ?? 0)) {
      return artistStats({ ...plan, intent: "artist_stats", entityType: "artist", artists: [am[0].item.name], tracks: [] });
    }
  }
  for (const w of wanted) {
    const t = await resolveTrack(w.title, w.artist, out);
    if (!t) {
      // Maybe they named an artist ("How many streams does Drake have?").
      if (!w.artist) {
        const a = await resolveArtist(w.title, out);
        if (a && wanted.length === 1) {
          return artistStats({ ...plan, intent: "artist_stats", entityType: "artist", artists: [a.name] });
        }
      }
      out.details.push(`I couldn't find a song called “${w.title}${w.artist ? ` by ${w.artist}` : ""}”.`);
      continue;
    }
    results.push({ t, stat: await trackSummary(t.id, date, dates) });
  }
  if (!results.length) return notFound(out, out.details.join(" ") || "I couldn't find that song.");

  out.asOf = date;
  out.sources.push(SRC.songs, SRC.chart("global", "daily"));
  const sentences: string[] = [];
  for (const { t, stat } of results) {
    if (stat.total != null) {
      let s = `${b(t.title)} by ${t.artistName} has ${b(fmtInt(stat.total))} streams on Spotify (${fmtCompact(stat.total)})`;
      if (stat.daily != null) s += ` and got ${b(fmtInt(stat.daily))} streams on ${fmtDate(stat.date)}`;
      s += stat.rank === 1 ? ". It's the most-streamed song of all time" : `. It's the ${ordinal(stat.rank!)} most-streamed song of all time`;
      if (stat.dailyChange != null && plan.metric === "daily_streams") s += `, and its daily streams changed ${fmtSigned(stat.dailyChange)} from the previous snapshot`;
      sentences.push(s + ".");
    } else if (stat.release) {
      sentences.push(
        `${b(t.title)} by ${t.artistName} has ${b(fmtInt(stat.release.totalStreams))} streams on Spotify (${fmtCompact(stat.release.totalStreams)})${stat.release.dailyStreams != null ? ` and got ${b(fmtInt(stat.release.dailyStreams))} on ${fmtDate(stat.release.date)}` : ""}.`,
      );
      out.sources.push(SRC.released(stat.release.yearFrom, stat.release.yearTo));
    } else if (stat.chart) {
      sentences.push(
        `${b(t.title)} by ${t.artistName} isn't in kworb's all-time top songs list yet. On the global daily chart for ${fmtDate(stat.chart.chartDate)} it's ${b(`#${stat.chart.position}`)} with ${b(fmtInt(stat.chart.streams))} streams${stat.chart.totalStreams ? `, and ${b(fmtInt(stat.chart.totalStreams))} streams accumulated while charting` : ""}.`,
      );
    } else if (stat.totals) {
      sentences.push(
        `${b(t.title)} by ${t.artistName} isn't in kworb's all-time top songs list or on the current global chart. It spent ${b(fmtInt(stat.totals.chartRuns))} days on the global daily chart (peak #${stat.totals.peak}), earning ${b(fmtInt(stat.totals.totalStreams))} streams while charting.`,
      );
    } else {
      sentences.push(`I found ${b(t.title)} by ${t.artistName}, but there are no stream figures stored for it yet.`);
    }
    if (stat.release) {
      const r = stat.release;
      out.details.push(
        r.yearFrom === r.yearTo
          ? `${t.title} was released in ${r.yearFrom}.`
          : `${t.title} was released ${releasedPhrase(r.yearFrom, r.yearTo)}, according to kworb's era lists.`,
      );
      if (stat.total != null) out.sources.push(SRC.released(r.yearFrom, r.yearTo));
    }
    if (stat.chart && stat.total != null) {
      out.details.push(
        `${t.title} is #${stat.chart.position} on the global daily chart (${fmtDate(stat.chart.chartDate)}) with ${fmtInt(stat.chart.streams)} streams${stat.chart.sevenDay ? ` and ${fmtInt(stat.chart.sevenDay)} over the last 7 days` : ""}.`,
      );
    }
    if (stat.totals?.chartRuns) {
      out.details.push(
        `${t.title} has spent ${fmtInt(stat.totals.chartRuns)} days on the global daily chart${stat.totals.top10Runs ? `, ${fmtInt(stat.totals.top10Runs)} of them in the top 10` : ""}, peaking at #${stat.totals.peak}${stat.totals.timesAtPeak && stat.totals.timesAtPeak > 1 ? ` (${stat.totals.timesAtPeak} times)` : ""}.`,
      );
    }
    out.sources.push(SRC.track(t.id));
  }
  out.headline = sentences.join(" ");
  // "How many streams did X get in 2027?" (but not "1999 by Prince", where the year is the title).
  const year = plan.filters.streamYear;
  if (year != null && results.length === 1 && !results[0].t.title.includes(String(year))) {
    const { t } = results[0];
    const [row, cov] = await Promise.all([
      prisma.yearlyStreams.findUnique({ where: { trackId_year: { trackId: t.id, year } } }),
      yearCoverage(year),
    ]);
    if (row && cov && row.startDate !== row.endDate) {
      const whole = cov.fullStart && cov.complete && (row.startDate < `${year}-01-01` || row.fromRelease);
      const window = `${fmtDate(row.fromRelease ? `${year}-01-01` : row.startDate)} to ${fmtDate(row.endDate)}`;
      out.headline =
        `${b(t.title)} by ${t.artistName} got ${b(fmtInt(row.streams))} streams on Spotify in ${year}${whole ? "" : ` (counted ${window})`}. ` +
        out.headline.replace(`${b(t.title)} by ${t.artistName} has`, "It has");
      if (!whole) out.assumptions.push(`SpotifyMuse has counted ${year} only from ${window} so far, so this isn't the whole year.`);
      out.footnotes.push(YEARLY_FOOTNOTE);
    } else {
      out.assumptions.push(
        cov
          ? `SpotifyMuse doesn't have ${year} streams counted for ${t.title} yet, so these are its all-time figures.`
          : `kworb doesn't publish streams per year, and SpotifyMuse only started counting them in December 2026, so these are all-time figures.`,
      );
    }
  }
  if (plan.metric === "release_year") {
    const lead = results.map(({ t, stat }) => {
      const r = stat.release;
      if (!r) return `kworb's release-year lists don't include ${b(t.title)} by ${t.artistName} (they cover songs with over 100 million streams), so I can't say when it came out.`;
      return r.yearFrom === r.yearTo
        ? `${b(t.title)} by ${t.artistName} was released in ${b(r.yearFrom)}.`
        : `${b(t.title)} by ${t.artistName} was released ${b(releasedPhrase(r.yearFrom, r.yearTo))} (kworb groups songs from before 2010 by era, not exact year).`;
    });
    // Avoid repeating the song's name: "X was released in 2019. It has N streams…"
    const rest =
      results.length === 1
        ? out.headline.replace(`${b(results[0].t.title)} by ${results[0].t.artistName} has`, "It has")
        : out.headline;
    out.headline = `${lead.join(" ")} ${rest}`;
    out.details = out.details.filter((d) => !/ was released /.test(d));
  }

  out.table = {
    columns: [
      COL.track(),
      COL.total(date ?? ""),
      COL.daily(date ?? ""),
      COL.rank("All-time #", "Position in kworb's all-time most-streamed songs list."),
      { key: "chartPos", label: "Global chart", format: "rank", hint: "Position on the latest global daily chart." },
      { key: "days", label: "Days charted", format: "int", hint: "Total days on the global daily chart." },
      { key: "peak", label: "Peak", format: "rank" },
      { key: "released", label: "Released", format: "text", hint: "From kworb's songs-by-release-year lists (eras before 2010)." },
    ],
    rows: results.map(({ t, stat }) => ({
      track: trackRef(t.id, t.title, t.artistName),
      released: stat.release ? releaseLabel(stat.release.yearFrom, stat.release.yearTo) : null,
      total: stat.total ?? stat.release?.totalStreams ?? null,
      daily: stat.daily ?? (stat.total == null ? stat.release?.dailyStreams ?? null : null),
      rank: stat.rank,
      chartPos: stat.chart?.position ?? null,
      days: stat.totals?.chartRuns ?? stat.chart?.chartRuns ?? null,
      peak: stat.totals?.peak ?? stat.chart?.peak ?? null,
    })),
  };

  const single = results.length === 1 ? results[0] : null;
  if (single && single.stat.history.length > 1) {
    out.chart = lineChart(
      "All-time streams",
      single.stat.history.map((h) => ({ date: h.date, value: h.totalStreams })),
      "compact",
    );
  }
  const name = results[0].t.title;
  out.suggestions = [
    `Show the stream history of ${name}`,
    `What are ${results[0].t.artistName.split(/,| & | and /)[0]}'s most streamed songs?`,
    "What is the most streamed song of all time on Spotify?",
  ];
  out.sources = dedupeSources(out.sources);
  return out;
}

async function trackSummary(trackId: string, date: string | null, dates: string[]) {
  const [stat, history, chartRow, totals, release] = await Promise.all([
    date ? prisma.trackStat.findUnique({ where: { trackId_date: { trackId, date } } }) : null,
    prisma.trackStat.findMany({ where: { trackId }, orderBy: { date: "asc" }, take: 400 }),
    prisma.chartEntry.findFirst({ where: { trackId, country: "global", chartType: "daily" }, orderBy: { chartDate: "desc" } }),
    prisma.chartTotal.findUnique({ where: { country_chartType_trackId: { country: "global", chartType: "daily", trackId } } }),
    prisma.songRelease.findUnique({ where: { trackId } }),
  ]);
  const rank = stat ? (await prisma.trackStat.count({ where: { date: date!, totalStreams: { gt: stat.totalStreams } } })) + 1 : null;
  const prevDate = date ? dates[dates.indexOf(date) + 1] : undefined;
  const prev = prevDate ? history.find((h) => h.date === prevDate) : undefined;
  const latestChartDate = (await chartDates("global", "daily"))[0];
  return {
    date: date ?? "",
    total: stat?.totalStreams ?? null,
    daily: stat?.dailyStreams ?? null,
    dailyChange: stat?.dailyStreams != null && prev?.dailyStreams != null ? stat.dailyStreams - prev.dailyStreams : null,
    rank,
    chart: chartRow && chartRow.chartDate === latestChartDate ? chartRow : null,
    totals,
    release,
    history,
  };
}

async function artistStats(plan: QueryPlan): Promise<Partial_> {
  const out = await artistStatsInner(plan);
  const year = plan.filters.streamYear;
  if (year != null && out.status === "ok" && plan.metric !== "monthly_listeners") {
    const name = plan.artists[0] ?? plan.tracks[0]?.title ?? "this artist";
    out.assumptions.push(`Streams per year are counted per song, not per artist, so these are all-time figures. Try “${name}'s most streamed songs in ${year}”.`);
    out.suggestions.unshift(`${name}'s most streamed songs in ${year}`);
  }
  return out;
}

async function artistStatsInner(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const names = plan.artists.length ? plan.artists : plan.tracks.map((t) => t.title);
  if (!names.length) return clarify(out, "Which artist should I look up?");
  const artist = await resolveArtist(names[0], out);
  if (!artist) {
    if (plan.tracks.length === 0) {
      const t = await resolveTrack(names[0], null, out);
      if (t) return trackStats({ ...plan, intent: "track_stats", entityType: "track", tracks: [{ title: t.title, artist: t.artistName }] });
    }
    return notFound(out, `I couldn't find an artist called “${names[0]}”.`);
  }
  const [aDates, lDates] = await Promise.all([datesFor("artistStat"), datesFor("listenerStat")]);
  const [stat, listeners, topSongs, chartCount] = await Promise.all([
    aDates[0] ? prisma.artistStat.findUnique({ where: { artistId_date: { artistId: artist.id, date: aDates[0] } } }) : null,
    lDates[0] ? prisma.listenerStat.findUnique({ where: { artistId_date: { artistId: artist.id, date: lDates[0] } } }) : null,
    topSongsFor(artist.id, 10),
    (async () => {
      const d = (await chartDates("global", "daily"))[0];
      if (!d) return 0;
      return prisma.chartEntry.count({ where: { country: "global", chartType: "daily", chartDate: d, track: { artists: { some: { artistId: artist.id } } } } });
    })(),
  ]);
  out.asOf = aDates[0] ?? lDates[0] ?? null;
  out.sources.push(SRC.artists, SRC.listeners, SRC.artist(artist.id));

  const parts: string[] = [];
  if (plan.metric === "monthly_listeners" && listeners) {
    parts.push(
      `${b(artist.name)} has ${b(fmtInt(listeners.listeners))} monthly listeners on Spotify${listeners.rank ? `, ranking ${b(ordinal(listeners.rank))}` : ""}${listeners.dailyChange != null ? ` (${fmtSigned(listeners.dailyChange)} on the day)` : ""}.`,
    );
    if (stat) parts.push(`Their songs have ${b(fmtInt(stat.totalStreams))} streams in total.`);
  } else if (stat) {
    parts.push(
      `${b(artist.name)} has ${b(fmtInt(stat.totalStreams))} total streams on Spotify (${fmtCompact(stat.totalStreams)})${stat.dailyStreams != null ? `, with ${b(fmtInt(stat.dailyStreams))} on ${fmtDate(aDates[0])}` : ""}.`,
    );
    if (listeners) parts.push(`They have ${b(fmtInt(listeners.listeners))} monthly listeners${listeners.rank ? ` (${ordinal(listeners.rank)})` : ""}.`);
  } else if (listeners) {
    parts.push(`${b(artist.name)} has ${b(fmtInt(listeners.listeners))} monthly listeners on Spotify${listeners.rank ? ` (${ordinal(listeners.rank)})` : ""}.`);
  } else {
    parts.push(`${b(artist.name)} isn't in kworb's artist totals or monthly listener lists, which cover the biggest artists on Spotify.`);
  }
  out.headline = parts.join(" ");
  if (stat?.leadStreams != null) {
    out.details.push(
      `As lead artist: ${fmtInt(stat.leadStreams)} streams${stat.soloStreams != null ? ` (solo: ${fmtInt(stat.soloStreams)})` : ""}${stat.featureStreams != null ? `; as a feature: ${fmtInt(stat.featureStreams)}` : ""}.`,
    );
  }
  if (chartCount) out.details.push(`${artist.name} has ${chartCount} ${chartCount === 1 ? "song" : "songs"} on the latest global daily chart.`);

  if (topSongs.rows.length) {
    out.details.push(`Their most-streamed song is ${topSongs.rows[0].title} with ${fmtInt(topSongs.rows[0].total)} streams.`);
    out.table = {
      columns: [COL.rank("#"), COL.track(), COL.total(topSongs.date!), COL.daily(topSongs.date!)],
      rows: topSongs.rows.map((r, i) => ({ rank: i + 1, track: trackRef(r.id, r.title, r.artistName), total: r.total, daily: r.daily })),
    };
  }
  const lHistory = await prisma.listenerStat.findMany({ where: { artistId: artist.id }, orderBy: { date: "asc" }, take: 400 });
  if (lHistory.length > 1) out.chart = lineChart("Monthly listeners", lHistory.map((h) => ({ date: h.date, value: h.listeners })), "compact");
  out.suggestions = [
    `Compare ${artist.name} and ${artist.name === "Drake" ? "Taylor Swift" : "Drake"}`,
    `How many songs does ${artist.name} have on the global chart?`,
    topSongs.rows[0] ? `How many streams does ${topSongs.rows[0].title} have?` : "Artist with the most monthly listeners right now",
  ];
  return out;
}

async function topSongsFor(artistId: string, limit: number) {
  const date = (await datesFor("trackStat"))[0];
  if (!date) return { date: null, rows: [] };
  const found = await artistSongs(artistId);
  return { date: found.date ?? date, rows: found.songs.slice(0, limit) };
}

async function compare(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const asTracks = plan.entityType === "track" || (plan.artists.length === 0 && plan.tracks.length > 0);
  const names = asTracks ? plan.tracks : plan.artists.map((a) => ({ title: a, artist: null as string | null }));
  if (names.length < 2) return clarify(out, "Which two (or more) artists or songs should I compare?");

  // Resolve every name; if artists don't match, try songs (and vice versa).
  type Ent = { kind: "artist"; a: ArtistMatch } | { kind: "track"; t: TrackMatch };
  const ents: Ent[] = [];
  for (const n of names) {
    const a = !asTracks ? await resolveArtist(n.title, out) : null;
    if (a) {
      ents.push({ kind: "artist", a });
      continue;
    }
    const t = await resolveTrack(n.title, n.artist, out);
    if (t) {
      ents.push({ kind: "track", t });
      continue;
    }
    const a2 = asTracks ? await resolveArtist(n.title, out) : null;
    if (a2) ents.push({ kind: "artist", a: a2 });
    else out.details.push(`I couldn't find “${n.title}”.`);
  }
  if (ents.length < 2) return notFound(out, `I need at least two matches to compare. ${out.details.join(" ")}`);
  const kind = ents[0].kind;
  if (ents.some((e) => e.kind !== kind)) {
    out.assumptions.push("Some names matched songs and others artists; comparing them on the same numbers anyway.");
  }

  const tDates = await datesFor("trackStat");
  const aDates = await datesFor("artistStat");
  const lDates = await datesFor("listenerStat");
  const rows: { ref: EntityRef; total: number | null; daily: number | null; listeners: number | null; history: { date: string; value: number | null }[] }[] = [];
  for (const e of ents) {
    if (e.kind === "artist") {
      const [s, l, hist, lhist] = await Promise.all([
        aDates[0] ? prisma.artistStat.findUnique({ where: { artistId_date: { artistId: e.a.id, date: aDates[0] } } }) : null,
        lDates[0] ? prisma.listenerStat.findUnique({ where: { artistId_date: { artistId: e.a.id, date: lDates[0] } } }) : null,
        prisma.artistStat.findMany({ where: { artistId: e.a.id }, orderBy: { date: "asc" }, take: 400 }),
        prisma.listenerStat.findMany({ where: { artistId: e.a.id }, orderBy: { date: "asc" }, take: 400 }),
      ]);
      rows.push({
        ref: artistRef(e.a.id, e.a.name),
        total: s?.totalStreams ?? null,
        daily: s?.dailyStreams ?? null,
        listeners: l?.listeners ?? null,
        history:
          plan.metric === "monthly_listeners"
            ? lhist.map((h) => ({ date: h.date, value: h.listeners }))
            : hist.map((h) => ({ date: h.date, value: plan.metric === "daily_streams" ? h.dailyStreams : h.totalStreams })),
      });
    } else {
      const [s, hist] = await Promise.all([
        tDates[0] ? prisma.trackStat.findUnique({ where: { trackId_date: { trackId: e.t.id, date: tDates[0] } } }) : null,
        prisma.trackStat.findMany({ where: { trackId: e.t.id }, orderBy: { date: "asc" }, take: 400 }),
      ]);
      rows.push({
        ref: trackRef(e.t.id, e.t.title, e.t.artistName),
        total: s?.totalStreams ?? null,
        daily: s?.dailyStreams ?? null,
        listeners: null,
        history: hist.map((h) => ({ date: h.date, value: plan.metric === "daily_streams" ? h.dailyStreams : h.totalStreams })),
      });
    }
  }

  const metricKey = plan.metric === "monthly_listeners" ? "listeners" : plan.metric === "daily_streams" ? "daily" : "total";
  const metricLabel = metricKey === "listeners" ? "monthly listeners" : metricKey === "daily" ? "daily streams" : "total streams";
  const ranked = [...rows].filter((r) => r[metricKey] != null).sort((x, y) => (y[metricKey] as number) - (x[metricKey] as number));
  out.asOf = (kind === "artist" ? (metricKey === "listeners" ? lDates[0] : aDates[0]) : tDates[0]) ?? null;
  out.sources.push(kind === "artist" ? (metricKey === "listeners" ? SRC.listeners : SRC.artists) : SRC.songs);

  if (ranked.length >= 2) {
    const [w, r2] = ranked;
    const wv = w[metricKey] as number;
    const lv = r2[metricKey] as number;
    const gap = wv - lv;
    out.headline =
      ranked.length === 2
        ? `${b(w.ref.label)} has more ${metricLabel} than ${r2.ref.label}: ${b(fmtInt(wv))} vs ${b(fmtInt(lv))} — a gap of ${b(fmtCompact(gap))} (${fmtPct(lv ? gap / lv : null, 0)}).`
        : `${b(w.ref.label)} leads on ${metricLabel} with ${b(fmtInt(wv))}, followed by ${ranked
            .slice(1)
            .map((r) => `${r.ref.label} (${fmtCompact(r[metricKey] as number)})`)
            .join(", ")}.`;
    if (metricKey === "total") {
      const withDaily = ranked.filter((r) => r.daily != null);
      if (withDaily.length >= 2) {
        const [d1, d2] = [...withDaily].sort((x, y) => y.daily! - x.daily!);
        out.details.push(`On the latest day, ${d1.ref.label} got ${fmtInt(d1.daily)} streams vs ${d2.ref.label}'s ${fmtInt(d2.daily)}.`);
        const behind = ranked[1];
        if (behind.daily != null && ranked[0].daily != null && behind.daily > ranked[0].daily) {
          const days = Math.ceil((ranked[0].total! - behind.total!) / (behind.daily - ranked[0].daily));
          out.details.push(`At current daily rates, ${behind.ref.label} would catch up in about ${fmtInt(days)} days.`);
        }
      }
    }
  } else {
    out.headline = `I found ${rows.map((r) => r.ref.label).join(" and ")}, but there isn't ${metricLabel} data for all of them to compare.`;
  }

  if (kind === "artist" && metricKey !== "listeners") out.footnotes.push(ARTIST_PRECISION);
  out.table = {
    columns: [
      { key: "entity", label: kind === "artist" ? "Artist" : "Song", format: "entity" },
      { key: "total", label: "Total streams", format: "int", hint: "All-time Spotify streams." },
      { key: "daily", label: "Daily", format: "int", hint: "Streams on the latest day kworb published." },
      ...(kind === "artist" ? [{ key: "listeners", label: "Monthly listeners", format: "int" as const }] : []),
    ],
    rows: rows.map((r) => ({ entity: r.ref, total: r.total, daily: r.daily, listeners: r.listeners })),
  };
  out.chart = barChart(
    metricLabel[0].toUpperCase() + metricLabel.slice(1),
    [...rows].sort((x, y) => ((y[metricKey] as number) ?? 0) - ((x[metricKey] as number) ?? 0)).map((r) => ({ name: r.ref.label, value: r[metricKey] })),
  );
  // History lines when more than one snapshot exists.
  const allDates = [...new Set(rows.flatMap((r) => r.history.map((h) => h.date)))].sort();
  if (allDates.length > 1) {
    out.extraCharts = [
      {
        type: "line",
        title: `${metricLabel[0].toUpperCase() + metricLabel.slice(1)} over time`,
        xKey: "date",
        series: rows.map((r, i) => ({ key: `s${i}`, label: r.ref.label })),
        data: allDates.map((d) => {
          const point: Record<string, string | number | null> = { date: d };
          rows.forEach((r, i) => (point[`s${i}`] = r.history.find((h) => h.date === d)?.value ?? null));
          return point;
        }),
        format: "compact",
      },
    ];
  }
  out.suggestions = [
    `Compare the monthly listeners of ${rows[0].ref.label} and ${rows[1].ref.label}`,
    `How many streams does ${rows[0].ref.label} have?`,
    `What are ${rows[1].ref.label}'s most streamed songs?`,
  ];
  return out;
}

async function chartRecords(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const { country, chartType } = plan;
  const count = await prisma.chartTotal.count({ where: { country, chartType } });
  if (!count) {
    const avail = await prisma.chartTotal.findMany({ distinct: ["country", "chartType"], select: { country: true, chartType: true } });
    return notFound(
      out,
      `Chart career records aren't stored for the ${countryName(country)} ${chartType} chart. Available: ${avail.map((a) => `${countryName(a.country)} ${a.chartType}`).join(", ") || "none yet"}.`,
    );
  }
  const field = plan.metric === "top10_runs" ? "top10Runs" : plan.metric === "peak_streams" ? "peakStreams" : plan.metric === "total_streams" || plan.metric === "chart_streams" ? "totalStreams" : "chartRuns";
  const where: Prisma.ChartTotalWhereInput = { country, chartType, [field]: { not: null } };
  if (plan.filters.artist) {
    const artist = await resolveArtist(plan.filters.artist, out);
    if (!artist) return notFound(out, `I couldn't find an artist called “${plan.filters.artist}”.`);
    where.trackId = { in: await artistTrackIds(artist.id) };
  }
  const rows = await prisma.chartTotal.findMany({ where, orderBy: { [field]: "desc" }, take: plan.limit });
  if (!rows.length) return notFound(out, "No chart records match that.");
  out.asOf = rows[0].date;
  out.sources.push(SRC.totals(country, chartType));
  const unit = chartType === "weekly" ? "weeks" : "days";
  const chartLabel = chartName(country, chartType);
  const top = rows[0];
  const desc =
    field === "top10Runs"
      ? `${b(fmtInt(top.top10Runs))} ${unit}`
      : field === "peakStreams"
        ? `${b(fmtInt(top.peakStreams))} streams in a single ${chartType === "weekly" ? "week" : "day"}`
        : field === "totalStreams"
          ? `${b(fmtInt(top.totalStreams))} streams while charting`
          : `${b(fmtInt(top.chartRuns))} ${unit}`;
  const what =
    field === "top10Runs" ? `the most ${unit} in the top 10 of` : field === "peakStreams" ? `the biggest single ${chartType === "weekly" ? "week" : "day"} on` : field === "totalStreams" ? "the most streams on" : `the most ${unit} on`;
  out.headline = `${b(top.title)} by ${top.artistName} has spent ${what} the ${chartLabel}: ${desc}${field === "chartRuns" && top.peak ? `, peaking at #${top.peak}` : ""}.`;
  if (field === "peakStreams" || field === "totalStreams") out.headline = `${b(top.title)} by ${top.artistName} has ${what.replace(/^the /, "the ")} the ${chartLabel}: ${desc}.`;
  out.table = {
    columns: [
      COL.rank(),
      COL.track(),
      { key: "runs", label: chartType === "weekly" ? "Weeks" : "Days", format: "int", hint: `Total ${unit} on the ${chartLabel}.` },
      { key: "top10", label: "Top 10", format: "int", hint: `${unit[0].toUpperCase() + unit.slice(1)} in the top 10.` },
      { key: "peak", label: "Peak", format: "text", hint: "Best position; (xN) = times at that peak." },
      { key: "peakStreams", label: `Best ${chartType === "weekly" ? "week" : "day"}`, format: "int", hint: "Most streams in a single chart period." },
      { key: "total", label: "Chart streams", format: "compact", hint: "Streams accumulated while on this chart." },
    ],
    rows: rows.map((r, i) => ({
      rank: i + 1,
      track: trackRef(r.trackId, r.title, r.artistName),
      runs: r.chartRuns,
      top10: r.top10Runs,
      peak: r.peak != null ? `#${r.peak}${r.timesAtPeak && r.timesAtPeak > 1 ? ` (x${r.timesAtPeak})` : ""}` : null,
      peakStreams: r.peakStreams,
      total: r.totalStreams,
    })),
  };
  out.chart = barChart(
    field === "top10Runs" ? `${unit} in top 10` : field === "peakStreams" ? "Best single period" : field === "totalStreams" ? "Chart streams" : `${unit} on chart`,
    rows.slice(0, 15).map((r) => ({ name: r.title, value: r[field] as number | null })),
    field === "peakStreams" || field === "totalStreams" ? "compact" : "int",
  );
  out.suggestions = [
    field === "chartRuns" ? `Which song has spent the most ${unit} in the top 10?` : `Which song has spent the most ${unit} on the ${chartLabel}?`,
    "What is the biggest single day on the global daily chart?",
    `How many streams does ${top.title} have?`,
  ];
  return out;
}

async function movers(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const losers = plan.direction === "losers";

  if (plan.entityType === "artist" || plan.metric === "monthly_listeners") {
    const dates = await datesFor("listenerStat");
    const date = dates[0];
    if (!date) return noData(out, "monthly listeners");
    out.asOf = date;
    out.sources.push(SRC.listeners);
    let rows: { artistId: string; name: string; listeners: number; change: number }[] = [];
    let period = "on the day";
    const back = plan.window === "7d" ? 7 : plan.window === "30d" ? 30 : 1;
    const then = back > 1 ? dateBefore(dates, date, back) : null;
    if (back > 1 && then) {
      const [now, before] = await Promise.all([
        prisma.listenerStat.findMany({ where: { date }, include: { artist: true } }),
        prisma.listenerStat.findMany({ where: { date: then }, select: { artistId: true, listeners: true } }),
      ]);
      const prev = new Map(before.map((p) => [p.artistId, p.listeners]));
      rows = now
        .filter((n) => prev.has(n.artistId))
        .map((n) => ({ artistId: n.artistId, name: n.artist.name, listeners: n.listeners, change: n.listeners - prev.get(n.artistId)! }));
      period = `since ${fmtDate(then)}`;
    } else {
      if (back > 1) out.assumptions.push(`Not enough stored history for ${back} days yet, so this shows the latest daily change.`);
      const now = await prisma.listenerStat.findMany({ where: { date, dailyChange: { not: null } }, include: { artist: true } });
      rows = now.map((n) => ({ artistId: n.artistId, name: n.artist.name, listeners: n.listeners, change: n.dailyChange! }));
    }
    rows.sort((a, b2) => (losers ? a.change - b2.change : b2.change - a.change));
    rows = rows.slice(0, plan.limit);
    if (!rows.length) return noData(out, "monthly listener changes");
    const t = rows[0];
    out.headline = `${b(t.name)} ${losers ? "lost" : "gained"} the most monthly listeners ${period}: ${b(fmtSigned(t.change))}, now at ${b(fmtInt(t.listeners))}.`;
    out.table = {
      columns: [
        COL.rank(),
        COL.artist(),
        { key: "change", label: "Change", format: "signed", hint: `Change in monthly listeners ${period}.` },
        { key: "pct", label: "%", format: "pct" },
        { key: "listeners", label: "Monthly listeners", format: "int" },
      ],
      rows: rows.map((r, i) => ({
        rank: i + 1,
        artist: artistRef(r.artistId, r.name),
        change: r.change,
        pct: r.listeners - r.change > 0 ? r.change / (r.listeners - r.change) : null,
        listeners: r.listeners,
      })),
    };
    out.chart = barChart("Change in monthly listeners", rows.slice(0, 15).map((r) => ({ name: r.name, value: r.change })));
    out.suggestions = [losers ? "Which artists gained the most monthly listeners?" : "Which artists lost the most monthly listeners?", "Artist with the most monthly listeners right now", `How many monthly listeners does ${t.name} have?`];
    return out;
  }

  // Songs: use the daily chart's change columns.
  const country = plan.country;
  const dates = await chartDates(country, "daily");
  const date = pickDate(dates, plan.date, out);
  if (!date) return notFound(out, `There's no daily chart stored for ${countryName(country)}.`);
  out.asOf = date;
  out.sources.push(SRC.chart(country, "daily"));
  const window = plan.window === "7d" || plan.window === "30d" ? "7d" : "1d";
  if (plan.window === "30d") out.assumptions.push("kworb's charts report 1-day and 7-day changes, so this uses the 7-day change.");
  const field = window === "7d" ? "sevenDayChange" : "streamsChange";
  const valueField = window === "7d" ? "sevenDay" : "streams";
  let rows = await prisma.chartEntry.findMany({
    where: { country, chartType: "daily", chartDate: date, [field]: { not: null } },
    orderBy: { [field]: losers ? "asc" : "desc" },
  });
  // A song needs a previous period to have gained or lost: skip (re-)entries whose change equals their total.
  rows = rows.filter((r) => {
    const v = r[valueField] as number | null;
    const ch = r[field] as number;
    return v != null && v - ch > 0;
  });
  if (plan.filters.artist) {
    const a = await resolveArtist(plan.filters.artist, out);
    if (a) {
      const ids = new Set(await artistTrackIds(a.id));
      rows = rows.filter((r) => ids.has(r.trackId));
    }
  }
  rows = rows.slice(0, plan.limit);
  if (!rows.length) return noData(out, "stream changes");
  const t = rows[0];
  const periodText = window === "7d" ? "over the last 7 days (vs the 7 days before)" : `on ${fmtDate(date)} (vs the day before)`;
  out.headline = `${b(t.title)} by ${t.artistName} is the biggest ${losers ? "loser" : "gainer"} on the ${chartName(country, "daily")} ${periodText}: ${b(fmtSigned(t[field]))} streams${t[valueField] ? `, to ${b(fmtInt(t[valueField]))}` : ""}.`;
  out.details.push("Songs without a previous period on the chart (debuts and re-entries) are left out.");
  out.table = {
    columns: [
      COL.rank("#"),
      COL.track(),
      { key: "change", label: window === "7d" ? "7-day Δ" : "Δ", format: "signed", hint: `Change in streams ${periodText}.` },
      { key: "pct", label: "%", format: "pct", hint: "Change as a share of the previous period's streams." },
      { key: "value", label: window === "7d" ? "7-day streams" : "Streams", format: "int" },
      { key: "pos", label: "Pos", format: "rank", hint: "Current chart position." },
    ],
    rows: rows.map((r, i) => {
      const ch = r[field] as number;
      const v = r[valueField] as number | null;
      return {
        rank: i + 1,
        track: trackRef(r.trackId, r.title, r.artistName),
        change: ch,
        pct: v != null && v - ch > 0 ? ch / (v - ch) : null,
        value: v,
        pos: r.position,
      };
    }),
  };
  out.chart = barChart(window === "7d" ? "7-day change in streams" : "Daily change in streams", rows.slice(0, 15).map((r) => ({ name: r.title, value: r[field] as number })));
  out.suggestions = [
    losers ? "Show me the biggest gainers in the last 7 days" : "Show me the biggest losers in the last 7 days",
    window === "7d" ? "Biggest gainers today" : "Biggest gainers in the last 7 days",
    "Which artists gained the most monthly listeners today?",
  ];
  return out;
}

async function history(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const isArtist = plan.entityType === "artist" || plan.metric === "monthly_listeners" || (plan.artists.length > 0 && plan.tracks.length === 0);
  const name = isArtist ? plan.artists[0] ?? plan.tracks[0]?.title : plan.tracks[0]?.title ?? plan.artists[0];
  if (!name) return clarify(out, "Which song or artist should I show the history for?");

  if (!isArtist) {
    const t = await resolveTrack(name, plan.tracks[0]?.artist ?? null, out);
    if (!t) {
      const a = await resolveArtist(name, out);
      if (a) return history({ ...plan, entityType: "artist", artists: [a.name], tracks: [] });
      return notFound(out, `I couldn't find “${name}”.`);
    }
    const [stats, positions] = await Promise.all([
      prisma.trackStat.findMany({ where: { trackId: t.id }, orderBy: { date: "asc" }, take: 400 }),
      prisma.chartEntry.findMany({
        where: { trackId: t.id, country: plan.country, chartType: plan.chartType },
        orderBy: { chartDate: "asc" },
        take: 400,
      }),
    ]);
    out.sources.push(SRC.songs, SRC.chart(plan.country, plan.chartType), SRC.track(t.id));
    const usePositions = plan.metric === "position" || (stats.length < 2 && positions.length >= 2);
    if (usePositions && positions.length) {
      const first = positions[0];
      const last = positions[positions.length - 1];
      out.asOf = last.chartDate;
      out.headline = `${b(t.title)} by ${t.artistName} moved from #${first.position} (${fmtDate(first.chartDate)}) to ${b(`#${last.position}`)} (${fmtDate(last.chartDate)}) on the ${chartName(plan.country, plan.chartType)}, across ${positions.length} stored charts.`;
      out.chart = lineChart("Chart position", positions.map((p) => ({ date: p.chartDate, value: p.position })), "rank");
      out.table = {
        columns: [
          { key: "date", label: "Chart date", format: "date" },
          COL.rank("Pos"),
          { key: "streams", label: "Streams", format: "int" },
          { key: "change", label: "Δ", format: "signed" },
        ],
        rows: [...positions].reverse().map((p) => ({ date: p.chartDate, rank: p.position, streams: p.streams, change: p.streamsChange })),
      };
    } else if (stats.length) {
      const first = stats[0];
      const last = stats[stats.length - 1];
      out.asOf = last.date;
      if (stats.length === 1) {
        out.headline = `${b(t.title)} by ${t.artistName} has ${b(fmtInt(last.totalStreams))} streams as of ${fmtDate(last.date)}${last.dailyStreams ? ` (${fmtInt(last.dailyStreams)} that day)` : ""}.`;
        out.details.push("SpotifyMuse has only one snapshot of this song so far. History builds up as the daily refresh runs.");
      } else {
        const gained = last.totalStreams - first.totalStreams;
        out.headline = `${b(t.title)} by ${t.artistName} went from ${fmtInt(first.totalStreams)} to ${b(fmtInt(last.totalStreams))} streams between ${fmtDate(first.date)} and ${fmtDate(last.date)} — ${b(fmtSigned(gained))} (${fmtCompact(gained / Math.max(1, (Date.parse(last.date) - Date.parse(first.date)) / 86_400_000))} a day on average).`;
        out.chart = lineChart(
          plan.metric === "daily_streams" ? "Daily streams" : "All-time streams",
          stats.map((s) => ({ date: s.date, value: plan.metric === "daily_streams" ? s.dailyStreams : s.totalStreams })),
          "compact",
        );
      }
      out.table = {
        columns: [{ key: "date", label: "Date", format: "date" }, COL.total(last.date), COL.daily(last.date)],
        rows: [...stats].reverse().map((s) => ({ date: s.date, total: s.totalStreams, daily: s.dailyStreams })),
      };
      if (positions.length > 1) {
        out.extraCharts = [lineChart(`Position on the ${chartName(plan.country, plan.chartType)}`, positions.map((p) => ({ date: p.chartDate, value: p.position })), "rank")];
      }
    } else {
      return noData(out, `stream history for ${t.title}`);
    }
    out.suggestions = [`How many streams does ${t.title} have?`, `Show the chart position history of ${t.title}`, `What are ${t.artistName.split(/,| & /)[0]}'s most streamed songs?`];
    return out;
  }

  const a = await resolveArtist(name, out);
  if (!a) return notFound(out, `I couldn't find an artist called “${name}”.`);
  const useListeners = plan.metric === "monthly_listeners";
  out.sources.push(useListeners ? SRC.listeners : SRC.artists, SRC.artist(a.id));
  const series = useListeners
    ? (await prisma.listenerStat.findMany({ where: { artistId: a.id }, orderBy: { date: "asc" }, take: 400 })).map((s) => ({ date: s.date, value: s.listeners }))
    : (await prisma.artistStat.findMany({ where: { artistId: a.id }, orderBy: { date: "asc" }, take: 400 })).map((s) => ({
        date: s.date,
        value: plan.metric === "daily_streams" ? s.dailyStreams : s.totalStreams,
      }));
  const label = useListeners ? "monthly listeners" : plan.metric === "daily_streams" ? "daily streams" : "total streams";
  if (!series.length) return noData(out, `${label} for ${a.name}`);
  const first = series[0];
  const last = series[series.length - 1];
  out.asOf = last.date;
  if (series.length === 1) {
    out.headline = `${b(a.name)} has ${b(fmtInt(last.value))} ${label} as of ${fmtDate(last.date)}.`;
    out.details.push("Only one snapshot is stored so far. History builds up as the daily refresh runs.");
  } else {
    const diff = (last.value ?? 0) - (first.value ?? 0);
    out.headline = `${b(a.name)}'s ${label} went from ${fmtInt(first.value)} (${fmtDate(first.date)}) to ${b(fmtInt(last.value))} (${fmtDate(last.date)}): ${b(fmtSigned(diff))}.`;
    out.chart = lineChart(label[0].toUpperCase() + label.slice(1), series, "compact");
  }
  out.table = {
    columns: [{ key: "date", label: "Date", format: "date" }, { key: "value", label: label[0].toUpperCase() + label.slice(1), format: "int" }],
    rows: [...series].reverse().map((s) => ({ date: s.date, value: s.value })),
  };
  out.suggestions = [`Compare ${a.name} and Drake`, `What are ${a.name}'s most streamed songs?`, `How many monthly listeners does ${a.name} have?`];
  return out;
}

async function count(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const { minStreams, maxStreams } = plan.filters;
  if (plan.entityType !== "artist" && (plan.filters.releasedFrom != null || plan.filters.releasedTo != null)) {
    return countByRelease(plan);
  }

  if (minStreams != null || maxStreams != null) {
    const range = { ...(minStreams != null ? { gte: minStreams } : {}), ...(maxStreams != null ? { lte: maxStreams } : {}) };
    const phrase = [minStreams != null ? `over ${fmtCompact(minStreams)}` : "", maxStreams != null ? `under ${fmtCompact(maxStreams)}` : ""].filter(Boolean).join(" and ");
    if (plan.entityType === "artist") {
      const listeners = plan.metric === "monthly_listeners";
      const dates = await datesFor(listeners ? "listenerStat" : "artistStat");
      const date = dates[0];
      if (!date) return noData(out, "artist data");
      out.asOf = date;
      out.sources.push(listeners ? SRC.listeners : SRC.artists);
      const field = listeners ? "listeners" : plan.metric === "daily_streams" ? "dailyStreams" : "totalStreams";
      const n = listeners
        ? await prisma.listenerStat.count({ where: { date, listeners: range } })
        : await prisma.artistStat.count({ where: { date, [field]: range } });
      out.headline = `${b(n)} artists have ${phrase} ${listeners ? "monthly listeners" : field === "dailyStreams" ? "daily streams" : "total streams"} on Spotify (${fmtDate(date)}).`;
      return out;
    }
    const dates = await datesFor("trackStat");
    const date = dates[0];
    if (!date) return noData(out, "the all-time songs list");
    out.asOf = date;
    out.sources.push(SRC.songs);
    const field = plan.metric === "daily_streams" ? "dailyStreams" : "totalStreams";
    const where: Prisma.TrackStatWhereInput = { date, [field]: range };
    if (plan.filters.artist) {
      const a = await resolveArtist(plan.filters.artist, out);
      if (!a) return notFound(out, `I couldn't find an artist called “${plan.filters.artist}”.`);
      where.trackId = { in: await artistTrackIds(a.id) };
    }
    const [n, rows] = await Promise.all([
      prisma.trackStat.count({ where }),
      prisma.trackStat.findMany({ where, orderBy: { [field]: "desc" }, take: plan.limit, include: { track: true } }),
    ]);
    out.headline = `${b(n)} ${n === 1 ? "song has" : "songs have"} ${phrase} ${field === "dailyStreams" ? "daily" : "all-time"} streams on Spotify${plan.filters.artist ? ` by ${plan.filters.artist}` : ""}, according to kworb (${fmtDate(date)}).`;
    if (minStreams != null && minStreams < 1e9) {
      out.footnotes.push("kworb's all-time list only includes Spotify's most-streamed songs, so counts for low thresholds are a lower bound.");
    }
    out.table = {
      columns: [COL.rank("#"), COL.track(), COL.total(date), COL.daily(date)],
      rows: rows.map((r, i) => ({ rank: i + 1, track: trackRef(r.trackId, r.track.title, r.track.artistName), total: r.totalStreams, daily: r.dailyStreams })),
    };
    if (n > rows.length) out.details.push(`Showing the top ${rows.length} of ${n}.`);
    return out;
  }

  if (plan.filters.artist) {
    // How many songs does X have on a chart / in the all-time list?
    const a = await resolveArtist(plan.filters.artist, out);
    if (!a) return notFound(out, `I couldn't find an artist called “${plan.filters.artist}”.`);
    if (plan.metric === "position" || plan.country !== "global" || plan.filters.positionMax) {
      const r = await chart({ ...plan, intent: "chart", limit: 100, filters: { ...plan.filters, artist: a.name } });
      return r;
    }
    const latest = (await datesFor("trackStat"))[0];
    if (!latest) return noData(out, "the all-time songs list");
    const { songs, date: songsDate } = await artistSongs(a.id);
    const date = songsDate ?? latest;
    const n = songs.length;
    const over1b = songs.filter((x) => x.total >= 1e9).length;
    out.asOf = date;
    out.sources.push(SRC.songs);
    out.headline = `${b(a.name)} has ${b(n)} ${n === 1 ? "song" : "songs"} in kworb's most-streamed lists (songs with over 100 million streams), ${b(over1b)} of them with over 1 billion streams.`;
    const top = { rows: songs.slice(0, plan.limit) };
    out.table = {
      columns: [COL.rank("#"), COL.track(), COL.total(date), COL.daily(date)],
      rows: top.rows.map((r, i) => ({ rank: i + 1, track: trackRef(r.id, r.title, r.artistName), total: r.total, daily: r.daily })),
    };
    return out;
  }
  return clarify(out, "What should I count? For example: “How many songs have over 3 billion streams?”");
}


// ---------------------------------------------------------------------------
// Release years (kworb's songs_<year>.html lists) and albums

/** "2016", "the 1980s", "before 1960" or "2005–2009" for a stored release period. */
export function releaseLabel(from: number, to: number): string {
  if (from === to) return String(from);
  if (from <= 1900) return `before ${to + 1}`;
  if (from % 10 === 0 && to === from + 9) return `the ${from}s`;
  return `${from}–${to}`;
}

/** "in 2016", "in the 1980s", "before 1960", "between 2005 and 2009". */
function releasedPhrase(from: number, to: number): string {
  if (from === to || (from % 10 === 0 && to === from + 9)) return `in ${releaseLabel(from, to)}`;
  if (from <= 1900) return releaseLabel(from, to);
  return `between ${from} and ${to}`;
}

/** "from 2016", "from the 1980s", "from 2015 or later" for a requested range. */
function rangePhrase(from: number | null, to: number | null): string {
  if (from != null && to != null) {
    if (from === to) return `released in ${from}`;
    if (from % 10 === 0 && to === from + 9) return `from the ${from}s`;
    return `released ${from}–${to}`;
  }
  if (from != null) return `released in ${from} or later`;
  if (to != null) return `released in ${to} or earlier`;
  return "";
}

const RELEASE_FOOTNOTE =
  "Release years come from kworb's “most streamed songs released in…” lists, which include songs with over 100 million streams (up to 1,000 per year). Before 2010 kworb groups songs by era (e.g. the 1980s, 2005–2009), so songs within an era aren't ordered by exact date.";

async function releaseDate(): Promise<string | null> {
  const agg = await prisma.songRelease.aggregate({ _max: { date: true } });
  return agg._max.date ?? null;
}

/** Shared filters for the release tables: period overlap, stream range and artist. */
async function releaseWhere(plan: QueryPlan, out: Partial_): Promise<{ where: Prisma.SongReleaseWhereInput; artist: ArtistMatch | null } | Partial_> {
  const { releasedFrom: from, releasedTo: to, minStreams, maxStreams } = plan.filters;
  const where: Prisma.SongReleaseWhereInput = {};
  // A stored era overlaps the requested years (e.g. "1985" matches the 1980s list).
  if (from != null) where.yearTo = { gte: from };
  if (to != null) where.yearFrom = { lte: to };
  const field = plan.metric === "daily_streams" ? "dailyStreams" : "totalStreams";
  if (minStreams != null || maxStreams != null) {
    where[field] = { ...(minStreams != null ? { gte: minStreams } : {}), ...(maxStreams != null ? { lte: maxStreams } : {}) };
  }
  let artist: ArtistMatch | null = null;
  if (plan.filters.artist) {
    artist = await resolveArtist(plan.filters.artist, out);
    if (!artist) return notFound(out, `I couldn't find an artist called “${plan.filters.artist}” in the data.`);
    where.trackId = { in: await artistTrackIds(artist.id) };
  }
  // Note when a requested year falls inside an era list.
  const eras = await prisma.songRelease.findMany({
    where: { ...(from != null ? { yearTo: { gte: from } } : {}), ...(to != null ? { yearFrom: { lte: to } } : {}), NOT: { yearFrom: { equals: prisma.songRelease.fields.yearTo } } },
    distinct: ["yearFrom", "yearTo"],
    select: { yearFrom: true, yearTo: true },
  });
  const partial = eras.filter((e) => (from != null && e.yearFrom < from) || (to != null && e.yearTo > to));
  if ((from != null || to != null) && partial.length) {
    out.assumptions.push(
      `kworb lists songs from before 2010 by era, so this includes every song from ${partial.map((e) => releaseLabel(e.yearFrom, e.yearTo)).join(", ")}.`,
    );
  }
  return { where, artist };
}

const YEARLY_FOOTNOTE =
  "kworb publishes no yearly totals, so SpotifyMuse counts them itself: a song's streams in a year are the change in its all-time total over that year, from its daily snapshots. Counting began on Dec 17, 2026, and covers songs in kworb's top lists (about 18,000 songs with over 100 million streams, plus the global charts).";

/** Earliest and latest dates counted for a year, and whether the whole year is covered. */
async function yearCoverage(year: number) {
  const [agg, prev] = await Promise.all([
    prisma.yearlyStreams.aggregate({ where: { year }, _min: { startDate: true }, _max: { endDate: true } }),
    prisma.yearlyStreams.count({ where: { year: year - 1 } }),
  ]);
  const end = agg._max.endDate;
  if (!end) return null;
  const start = prev ? `${year}-01-01` : (agg._min.startDate ?? end);
  return { start, end, fullStart: prev > 0, complete: end >= `${year}-12-31` || end.slice(0, 4) > String(year) };
}

/** "the most streams in 2027": rank by streams counted within the year. */
async function topTracksByYear(plan: QueryPlan, year: number): Promise<Partial_> {
  const cov = await yearCoverage(year);
  if (!cov || cov.start === cov.end) {
    // Nothing counted for that year (before tracking began): rank that year's releases instead.
    const fallback = await topTracksByRelease({
      ...plan,
      filters: { ...plan.filters, streamYear: null, releasedFrom: plan.filters.releasedFrom ?? year, releasedTo: plan.filters.releasedTo ?? year },
    });
    fallback.assumptions.unshift(
      cov
        ? `SpotifyMuse only started counting ${year}'s streams on ${fmtDate(cov.end)}, so there's nothing to rank yet. This ranks songs released in ${year} by their all-time streams instead.`
        : `kworb doesn't publish how many streams songs got within a single year, and SpotifyMuse only started counting in December 2026, so this ranks songs released in ${year} by their all-time streams.`,
    );
    return fallback;
  }

  const out = base();
  out.asOf = cov.end;
  const where: Prisma.YearlyStreamsWhereInput = { year };
  let artistName: string | null = null;
  if (plan.filters.artist) {
    const artist = await resolveArtist(plan.filters.artist, out);
    if (!artist) return notFound(out, `I couldn't find an artist called “${plan.filters.artist}” in the data.`);
    artistName = artist.name;
    where.trackId = { in: await artistTrackIds(artist.id) };
  }
  if (plan.filters.minStreams != null || plan.filters.maxStreams != null) {
    where.streams = {
      ...(plan.filters.minStreams != null ? { gte: plan.filters.minStreams } : {}),
      ...(plan.filters.maxStreams != null ? { lte: plan.filters.maxStreams } : {}),
    };
  }
  const [rows, total] = await Promise.all([
    prisma.yearlyStreams.findMany({ where, orderBy: [{ streams: plan.order }], take: plan.limit, include: { track: true } }),
    prisma.yearlyStreams.count({ where }),
  ]);
  if (!rows.length) return notFound(out, `No songs${artistName ? ` by ${artistName}` : ""} have streams counted for ${year}.`);

  const period = cov.fullStart && cov.complete ? `in ${year}` : `in ${year} (counted ${fmtDate(cov.start)} to ${fmtDate(cov.end)})`;
  const top = rows[0];
  const word = plan.order === "asc" ? "fewest" : "most";
  out.headline =
    plan.singular || plan.limit === 1
      ? `${b(top.track.title)} by ${top.track.artistName} got the ${word} streams on Spotify ${period}${artistName ? ` of any ${artistName} song` : ""}: ${b(fmtInt(top.streams))}.`
      : `The songs with the ${word} Spotify streams ${period}${artistName ? ` by ${artistName}` : ""}. ${b(top.track.title)} by ${top.track.artistName} leads with ${b(fmtInt(top.streams))}.`;
  if (!cov.complete || !cov.fullStart) {
    out.assumptions.push(
      `SpotifyMuse has counted ${year} only from ${fmtDate(cov.start)} to ${fmtDate(cov.end)} so far, so these are streams in that window, not the whole year.`,
    );
  }
  if (total > rows.length) out.details.push(`${fmtInt(total)} songs counted; showing ${rows.length}.`);
  out.table = {
    columns: [
      COL.rank(),
      COL.track(),
      { key: "year", label: `Streams in ${year}`, format: "int", hint: `Streams counted ${fmtDate(cov.start)} – ${fmtDate(cov.end)}: the change in each song's all-time total.` },
      COL.total(cov.end),
    ],
    rows: rows.map((r, i) => ({
      rank: i + 1,
      track: trackRef(r.trackId, r.track.title, r.track.artistName),
      year: r.streams,
      total: r.endTotal,
    })),
  };
  out.chart = barChart(`Streams in ${year}`, rows.slice(0, 15).map((r) => ({ name: r.track.title, value: r.streams })));
  out.footnotes.push(YEARLY_FOOTNOTE);
  out.sources.push(SRC.songs, SRC.released(year, year));
  out.suggestions.push(`Most streamed songs released in ${year}`);
  return out;
}

async function topTracksByRelease(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const date = await releaseDate();
  if (!date) return noData(out, "kworb's release-year lists");
  out.asOf = date;
  const w = await releaseWhere(plan, out);
  if ("status" in w) return w;
  const { where, artist } = w;
  const { releasedFrom: from, releasedTo: to, minStreams } = plan.filters;

  const byAge = plan.metric === "release_year";
  const field = plan.metric === "daily_streams" ? "dailyStreams" : "totalStreams";
  const orderBy: Prisma.SongReleaseOrderByWithRelationInput[] = byAge
    ? [{ yearTo: plan.order }, { yearFrom: plan.order }, { totalStreams: "desc" }]
    : field === "dailyStreams"
      ? [{ dailyStreams: { sort: plan.order, nulls: "last" } }]
      : [{ totalStreams: plan.order }];
  const [rows, total] = await Promise.all([
    prisma.songRelease.findMany({ where, orderBy, take: plan.limit, include: { track: true } }),
    prisma.songRelease.count({ where }),
  ]);
  if (!rows.length) {
    return notFound(
      out,
      `No songs ${[rangePhrase(from, to), minStreams != null ? `with over ${fmtCompact(minStreams)} streams` : "", artist ? `by ${artist.name}` : ""].filter(Boolean).join(" ")} are in kworb's release-year lists.`,
    );
  }

  const top = rows[0];
  const label = (r: (typeof rows)[number]) => releaseLabel(r.yearFrom, r.yearTo);
  const scope = [
    minStreams != null ? `with over ${fmtCompact(minStreams)} streams` : "",
    rangePhrase(from, to),
    artist ? `by ${artist.name}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (byAge) {
    const oldest = plan.order === "asc";
    const sameEra = rows.filter((r) => r.yearFrom === top.yearFrom && r.yearTo === top.yearTo).length;
    out.headline =
      `The ${oldest ? "oldest" : "newest"} songs on Spotify${scope ? ` ${scope}` : ""} are from ${b(label(top))}` +
      (sameEra > 1 && top.yearFrom !== top.yearTo
        ? `, led by ${b(top.track.title)} by ${top.track.artistName} with ${b(fmtInt(top.totalStreams))} streams.`
        : `: ${b(top.track.title)} by ${top.track.artistName}, with ${b(fmtInt(top.totalStreams))} streams.`);
    if (top.yearFrom !== top.yearTo) {
      out.details.push(`kworb groups songs released ${label(top)} together, so they're listed by streams rather than exact release date.`);
    }
  } else if (plan.singular) {
    out.headline = `The most-streamed song${scope ? ` ${scope}` : ""} is ${b(top.track.title)} by ${top.track.artistName}${top.yearFrom === top.yearTo && from === to ? "" : ` (released ${label(top)})`}, with ${b(fmtInt(top.totalStreams))} all-time streams on Spotify.`;
  } else {
    const what = field === "dailyStreams" ? "daily streams" : "all-time streams";
    const others = [minStreams != null ? `with over ${fmtCompact(minStreams)} streams` : "", rangePhrase(from, to)].filter(Boolean).join(" ");
    out.headline = artist
      ? `${artist.name}'s top ${rows.length} songs${others ? ` ${others}` : ""}, ranked by ${what}. ${b(top.track.title)} leads with ${b(fmtInt(field === "dailyStreams" ? top.dailyStreams : top.totalStreams))}.`
      : `The top ${rows.length} songs${scope ? ` ${scope}` : ""} by ${what}. ${b(top.track.title)} by ${top.track.artistName} leads with ${b(fmtInt(field === "dailyStreams" ? top.dailyStreams : top.totalStreams))}.`;
  }
  if (total > rows.length) out.details.push(`${fmtInt(total)} songs match in total; showing ${rows.length}.`);

  out.table = {
    columns: [
      COL.rank("#"),
      COL.track(),
      { key: "released", label: "Released", format: "text", hint: "Release year (or era before 2010) from kworb's songs-by-year lists." },
      COL.total(date),
      COL.daily(date),
    ],
    rows: rows.map((r, i) => ({
      rank: i + 1,
      track: trackRef(r.trackId, r.track.title, r.track.artistName),
      released: label(r),
      total: r.totalStreams,
      daily: r.dailyStreams,
    })),
  };
  out.chart = barChart(
    field === "dailyStreams" && !byAge ? "Daily streams" : "All-time streams",
    rows.slice(0, 15).map((r) => ({ name: r.track.title, value: field === "dailyStreams" && !byAge ? r.dailyStreams : r.totalStreams })),
  );
  out.sources = dedupeSources(rows.map((r) => SRC.released(r.yearFrom, r.yearTo))).slice(0, 4);
  out.footnotes.push(RELEASE_FOOTNOTE);
  const year = from ?? to ?? top.yearTo;
  out.suggestions = [
    `How many songs from ${year} have over 1 billion streams?`,
    byAge ? `Most streamed songs from the 1980s` : `What are the oldest songs with over 1 billion streams?`,
    `When was ${top.track.title} released?`,
  ];
  return out;
}

async function countByRelease(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const date = await releaseDate();
  if (!date) return noData(out, "kworb's release-year lists");
  out.asOf = date;
  const w = await releaseWhere(plan, out);
  if ("status" in w) return w;
  const { where, artist } = w;
  const { releasedFrom: from, releasedTo: to, minStreams, maxStreams } = plan.filters;
  const field = plan.metric === "daily_streams" ? "dailyStreams" : "totalStreams";
  const [n, rows] = await Promise.all([
    prisma.songRelease.count({ where }),
    prisma.songRelease.findMany({ where, orderBy: { [field]: "desc" }, take: plan.limit, include: { track: true } }),
  ]);
  const threshold = [
    minStreams != null ? `over ${fmtCompact(minStreams)}` : "",
    maxStreams != null ? `under ${fmtCompact(maxStreams)}` : "",
  ]
    .filter(Boolean)
    .join(" and ");
  out.headline = `${b(fmtInt(n))} ${n === 1 ? "song" : "songs"} ${rangePhrase(from, to)}${artist ? ` by ${artist.name}` : ""} ${n === 1 ? "has" : "have"} ${threshold ? `${threshold} ${field === "dailyStreams" ? "daily" : "total"} streams` : "over 100M streams"} on Spotify, according to kworb (${fmtDate(date)}).`;
  if (rows.length) {
    out.table = {
      columns: [COL.rank("#"), COL.track(), { key: "released", label: "Released", format: "text" }, COL.total(date), COL.daily(date)],
      rows: rows.map((r, i) => ({
        rank: i + 1,
        track: trackRef(r.trackId, r.track.title, r.track.artistName),
        released: releaseLabel(r.yearFrom, r.yearTo),
        total: r.totalStreams,
        daily: r.dailyStreams,
      })),
    };
    if (n > rows.length) out.details.push(`Showing the top ${rows.length} of ${fmtInt(n)}.`);
  }
  // Each year list stops at 1,000 songs, so a count over a full list may be a lower bound.
  if (minStreams == null || minStreams < 3e8) {
    const periods = await prisma.songRelease.groupBy({ by: ["yearFrom", "yearTo"], where, _count: true });
    const sizes = await Promise.all(
      periods.map((p) => prisma.songRelease.count({ where: { yearFrom: p.yearFrom, yearTo: p.yearTo } })),
    );
    if (sizes.some((n) => n >= 1000)) {
      out.footnotes.push("kworb lists at most 1,000 songs per year, so counts with low thresholds can be a lower bound.");
    }
  }
  out.sources = dedupeSources(rows.map((r) => SRC.released(r.yearFrom, r.yearTo))).slice(0, 4);
  out.footnotes.push(RELEASE_FOOTNOTE);
  out.suggestions = [
    `Most streamed songs ${rangePhrase(from, to) || "from 2016"}`,
    "What are the oldest songs with over 1 billion streams?",
    "What are the most streamed albums on Spotify?",
  ];
  return out;
}

async function topAlbums(plan: QueryPlan): Promise<Partial_> {
  const out = base();
  const agg = await prisma.album.aggregate({ _max: { date: true } });
  const date = agg._max.date;
  if (!date) return noData(out, "kworb's album list");
  out.asOf = date;
  out.sources.push(SRC.albums);
  const daily = plan.metric === "daily_streams";
  const field = daily ? "dailyStreams" : "totalStreams";
  let rows = await prisma.album.findMany({
    orderBy: field === "dailyStreams" ? { dailyStreams: { sort: plan.order, nulls: "last" } } : { totalStreams: plan.order },
  });
  let artistName: string | null = null;
  if (plan.filters.artist || plan.artists.length) {
    const wanted = plan.filters.artist ?? plan.artists[0];
    const a = await resolveArtist(wanted, out);
    artistName = a?.name ?? wanted;
    const key = nameKey(artistName);
    rows = rows.filter((r) => (a && r.artistId === a.id) || nameKey(r.artistName) === key);
    if (!rows.length) {
      return notFound(out, `None of ${artistName}'s albums are in kworb's top 200 most-streamed albums.`);
    }
  }
  const shown = rows.slice(0, plan.limit);
  const top = shown[0];
  const value = (r: (typeof rows)[number]) => (daily ? r.dailyStreams : r.totalStreams);
  if (artistName) {
    out.headline =
      shown.length === 1 || plan.singular
        ? `${artistName}'s most-streamed album on Spotify is ${b(top.title)}, with ${b(fmtInt(top.totalStreams))} streams across its tracks.`
        : `${artistName} has ${b(rows.length)} ${rows.length === 1 ? "album" : "albums"} in kworb's top 200. ${b(top.title)} leads with ${b(fmtInt(value(top)))} ${daily ? "daily " : ""}streams.`;
  } else if (plan.singular) {
    out.headline = `${b(top.title)} by ${top.artistName} is the most-streamed album ${daily ? "right now" : "of all time"} on Spotify, with ${b(fmtInt(value(top)))} ${daily ? "streams on the latest day" : "streams across its tracks"}.`;
  } else {
    out.headline = `The ${shown.length} most-streamed albums on Spotify${daily ? " by daily streams" : ""}. ${b(top.title)} by ${top.artistName} leads with ${b(fmtInt(value(top)))}.`;
  }
  out.table = {
    columns: [
      COL.rank("#", "Position in kworb's most-streamed albums list."),
      { key: "album", label: "Album", format: "text" },
      COL.artist(),
      COL.total(date),
      COL.daily(date),
    ],
    rows: shown.map((r) => ({
      rank: r.rank,
      album: r.title,
      artist: r.artistId ? artistRef(r.artistId, r.artistName) : r.artistName,
      total: r.totalStreams,
      daily: r.dailyStreams,
    })),
  };
  out.chart = barChart(daily ? "Daily streams" : "All-time streams", shown.slice(0, 15).map((r) => ({ name: r.title, value: value(r) })));
  out.footnotes.push("Album streams are the sum of the album's tracks, as published by kworb.net. The list covers the top 200 albums.");
  out.suggestions = [
    `What are ${top.artistName}'s most streamed songs?`,
    "What is the most streamed song of all time on Spotify?",
    "What are the oldest songs with over 1 billion streams?",
  ];
  return out;
}

// ---------------------------------------------------------------------------
// Small builders

function barChart(title: string, items: { name: string; value: number | null }[], format: ChartSpec["format"] = "compact"): ChartSpec {
  return { type: "bar", title, xKey: "name", series: [{ key: "value", label: title }], data: items, format };
}

function lineChart(title: string, points: { date: string; value: number | null }[], format: ChartSpec["format"]): ChartSpec {
  return { type: "line", title, xKey: "date", series: [{ key: "value", label: title }], data: points, format };
}

function dedupeSources(s: Source[]) {
  const seen = new Set<string>();
  return s.filter((x) => (seen.has(x.url) ? false : (seen.add(x.url), true)));
}

function noData(out: Partial_, what: string): Partial_ {
  out.status = "no_data";
  out.headline = `There's no data for ${what} yet. Run \`npm run scrape\` (or wait for the daily refresh) to load it from kworb.net.`;
  return out;
}

function notFound(out: Partial_, message: string): Partial_ {
  out.status = "not_found";
  out.headline = message;
  out.suggestions = out.suggestions.length
    ? out.suggestions
    : ["What is the most streamed song of all time on Spotify?", "Artist with the most monthly listeners right now", "Top 10 songs on the global daily chart"];
  return out;
}

function clarify(out: Partial_, message: string): Partial_ {
  out.status = "clarify";
  out.headline = message;
  out.suggestions = [
    "What is the most streamed song of all time on Spotify?",
    "Compare the total streams of Taylor Swift and Drake",
    "Top 10 songs by daily streams in the US yesterday",
  ];
  return out;
}

// ---------------------------------------------------------------------------

/** "The 10th most streamed ...": run the ranking down to that place, then answer with that row. */
async function executeNth(plan: QueryPlan, nth: number): Promise<Partial_> {
  const around = 5;
  const out = await executePlan({ ...plan, nth: null, singular: false, limit: Math.max(plan.limit, nth + (nth > 10 ? around : 0)) });
  if (out.status !== "ok" || !out.table) return out;
  if (plan.metric === "release_year") {
    out.assumptions.push(`kworb gives release years, not exact dates, so I can't pick out a single ${ordinal(nth)} song; here is the list in order.`);
    return out;
  }
  const { rows, columns } = out.table;
  const row = rows[nth - 1];
  if (!row) {
    out.headline = rows.length
      ? `There's no ${ordinal(nth)} place to show: only ${b(rows.length)} ${rows.length === 1 ? "entry is" : "entries are"} in the data for that. Here ${rows.length === 1 ? "it is" : "they are"}.`
      : out.headline;
    return out;
  }

  const cell = row.track ?? row.album ?? row.artist;
  const name = typeof cell === "object" && cell !== null ? cell.label : String(cell ?? "");
  const label = (c: Cell | undefined): string | null => (c == null ? null : typeof c === "object" ? c.label : String(c));
  const credit = row.track != null ? (typeof row.track === "object" ? (row.track.sub ?? null) : null) : row.album != null ? label(row.artist) : null;
  const who = `${b(name)}${credit ? ` by ${credit}` : ""}`;
  const daily = plan.metric === "daily_streams";
  const what = plan.entityType === "album" || row.album != null ? "album" : row.track != null ? "song" : "artist";
  const isChart = columns.some((c) => c.key === "change" && c.format === "change");
  if (isChart) {
    out.headline = `${who} is ${plan.filters.artist || plan.filters.newEntriesOnly || plan.filters.enteredTopN ? `${ordinal(nth)} among these entries, at ${b(`#${fmtInt(row.rank as number)}`)}` : b(`#${fmtInt(row.rank as number)}`)} on the ${chartName(plan.country, plan.chartType)} for ${fmtDate(out.asOf)}${row.streams != null ? `, with ${b(fmtInt(row.streams as number))} streams` : ""}.`;
  } else if (plan.intent === "chart_records" || plan.intent === "movers") {
    const key = plan.intent === "movers" ? "change" : plan.metric === "top10_runs" ? "top10" : plan.metric === "peak_streams" ? "peakStreams" : plan.metric === "chart_runs" ? "runs" : "total";
    const col = columns.find((c) => c.key === key) ?? columns[2];
    const v = row[col.key];
    out.headline = `${who} is ${b(ordinal(nth))} in this ranking${typeof v === "number" ? ` (${col.label}: ${b(col.format === "signed" ? fmtSigned(v) : fmtInt(v))})` : ""}.`;
  } else {
    const key = ["listeners", "year"].find((k) => row[k] != null) ?? (daily ? "daily" : "total");
    const unit = key === "listeners" ? "monthly listeners" : key === "year" ? `streams in ${plan.filters.streamYear}` : key === "daily" ? `streams on ${fmtDate(out.asOf)}` : "all-time streams";
    const range = rangePhrase(plan.filters.releasedFrom, plan.filters.releasedTo);
    const place = b(`${ordinal(nth)} ${plan.order === "asc" ? "least" : "most"}-streamed`);
    const when = `${key === "daily" ? " right now" : ""}${key !== "year" && range ? ` ${range}` : ""}`;
    const amount = b(fmtInt(row[key] as number));
    const artist = plan.filters.artist ? (await findArtists(plan.filters.artist, 1))[0]?.item.name : null;
    out.headline =
      key === "listeners"
        ? `${who} has the ${b(`${ordinal(nth)} most`)} monthly listeners on Spotify, with ${amount}.`
        : artist
          ? `${artist}'s ${place} ${what}${when} on Spotify is ${b(name)}, with ${amount} ${unit}.`
          : `${who} is the ${place} ${what}${when} on Spotify, with ${amount} ${unit}.`;
  }
  // Show the place with its neighbours rather than hundreds of rows above it.
  if (nth > 10) {
    const from = Math.max(0, nth - 1 - around);
    out.table = { ...out.table, rows: rows.slice(from, nth + around) };
    out.chart = undefined;
    out.details = [`Showing places ${from + 1} to ${Math.min(rows.length, nth + around)}.`];
  } else {
    out.details = out.details.filter((d) => !/showing \d/i.test(d));
  }
  if (name) out.suggestions = [what === "song" ? `How many streams does ${name} have?` : `What are ${what === "album" ? credit : name}'s most streamed songs?`, ...out.suggestions.slice(1)];
  return out;
}

export async function executePlan(plan: QueryPlan): Promise<Partial_> {
  if (plan.nth != null && plan.nth > 1) {
    const out = await executeNth(plan, plan.nth);
    out.assumptions = [...new Set(out.assumptions)];
    return out;
  }
  let out: Partial_;
  switch (plan.intent) {
    case "top_tracks":
      out = plan.country !== "global" ? await chart({ ...plan, intent: "chart" }) : await topTracks(plan);
      break;
    case "top_artists":
      out = await topArtists(plan);
      if (plan.country !== "global") out.assumptions.unshift("Artist totals and monthly listeners are only published globally.");
      break;
    case "top_albums":
      out = await topAlbums(plan);
      if (plan.country !== "global") out.assumptions.unshift("Album totals are only published globally.");
      break;
    case "chart":
      out = await chart(plan);
      break;
    case "track_stats":
      out = await trackStats(plan);
      break;
    case "artist_stats":
      out = await artistStats(plan);
      break;
    case "compare":
      out = await compare(plan);
      break;
    case "chart_records":
      out = await chartRecords(plan);
      break;
    case "movers":
      out = await movers(plan);
      break;
    case "history":
      out = await history(plan);
      break;
    case "count":
      out = await count(plan);
      break;
    case "unsupported":
      out = base();
      out.status = "unsupported";
      out.headline =
        plan.clarification ??
        "That's outside what SpotifyMuse can answer: it only knows Spotify streaming numbers from kworb.net (streams, charts and monthly listeners).";
      out.suggestions = ["What is the most streamed song of all time on Spotify?", "Who has the highest daily streams right now?"];
      break;
    case "clarify":
    default:
      out = clarify(base(), plan.clarification ?? "Could you rephrase that? I wasn't sure what to look up.");
  }
  out.assumptions = [...new Set([...plan.assumptions.filter((a) => !out.assumptions.includes(a)), ...out.assumptions])];
  out.sources = dedupeSources(out.sources);
  return out;
}

export type { Cell };
