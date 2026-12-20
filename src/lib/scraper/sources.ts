/**
 * Registry of kworb.net pages SpotifyMuse ingests.
 *
 * Each source knows its URL, how to parse the page into plain records and how
 * to store them. To add a page, write a parser that returns one of the record
 * kinds below (or a new kind plus a store function in store.ts) and add an
 * entry to `buildSources`.
 */
import crypto from "node:crypto";
import { KWORB_BASE } from "./http";
import {
  extractPageDate,
  parseCreditCell,
  parseMainTable,
  parseNum,
  parseTimes,
  type CreditCell,
  type LinkedEntity,
} from "./parse";

export interface Credit {
  trackId: string;
  title: string;
  artistName: string;
  artists: LinkedEntity[];
}

export interface SongRow extends Credit {
  rank: number;
  totalStreams: number;
  dailyStreams: number | null;
}
export interface ArtistRow {
  rank: number;
  artist: LinkedEntity;
  totalStreams: number;
  dailyStreams: number | null;
  leadStreams: number | null;
  soloStreams: number | null;
  featureStreams: number | null;
}
export interface ListenerRow {
  artist: LinkedEntity;
  rank: number | null;
  listeners: number;
  dailyChange: number | null;
  peakRank: number | null;
  peakListeners: number | null;
}
export interface ChartRow extends Credit {
  position: number;
  positionChange: string | null;
  chartRuns: number | null;
  peak: number | null;
  timesAtPeak: number | null;
  streams: number | null;
  streamsChange: number | null;
  sevenDay: number | null;
  sevenDayChange: number | null;
  totalStreams: number | null;
}
export interface ChartTotalRow extends Credit {
  chartRuns: number | null;
  top10Runs: number | null;
  peak: number | null;
  timesAtPeak: number | null;
  peakStreams: number | null;
  totalStreams: number | null;
}

export interface AlbumRow {
  rank: number;
  artistId: string | null;
  artistName: string;
  title: string;
  totalStreams: number;
  dailyStreams: number | null;
}

export type Parsed =
  | { kind: "songs"; date: string | null; rows: SongRow[] }
  | { kind: "artists"; date: string | null; rows: ArtistRow[] }
  | { kind: "listeners"; date: string | null; rows: ListenerRow[] }
  | { kind: "chart"; country: string; chartType: "daily" | "weekly"; date: string | null; rows: ChartRow[] }
  | { kind: "chartTotals"; country: string; chartType: "daily" | "weekly"; date: string | null; rows: ChartTotalRow[] }
  | { kind: "releases"; yearFrom: number; yearTo: number; date: string | null; rows: SongRow[] }
  | { kind: "albums"; date: string | null; rows: AlbumRow[] };

export interface Source {
  id: string;
  url: string;
  /** Lower runs first. Global charts first: their date is the reference date for list pages. */
  priority: number;
  parse(html: string): Parsed;
}

/** Stable fallback ID for the rare row without a Spotify track link. */
function syntheticTrackId(artist: string, title: string) {
  return "x" + crypto.createHash("sha1").update(`${artist}\u0000${title}`.toLowerCase()).digest("hex").slice(0, 21);
}

function toCredit(c: CreditCell): Credit {
  return {
    trackId: c.track?.id ?? syntheticTrackId(c.artistName, c.title),
    title: c.title,
    artistName: c.artistName || c.artists.map((a) => a.name).join(", "),
    artists: c.artists,
  };
}

const CREDIT_KEYS = ["artistandtitle", "track", "song", "title", "artisttitle"];

export function parseSongs(html: string): Parsed {
  const t = parseMainTable(html);
  if (!t.has(...CREDIT_KEYS) || !t.has("streams", "total")) {
    throw new Error(`songs: unexpected headers ${JSON.stringify(t.headers)}`);
  }
  const rows: SongRow[] = [];
  t.rows.forEach((row, i) => {
    const cell = t.cell(row, ...CREDIT_KEYS);
    const total = parseNum(t.text(row, "streams", "total"));
    if (!cell || total == null) return;
    rows.push({
      ...toCredit(parseCreditCell(t.$, cell)),
      rank: parseNum(t.text(row, "pos", "rank", "")) ?? i + 1,
      totalStreams: total,
      dailyStreams: parseNum(t.text(row, "daily")),
    });
  });
  return { kind: "songs", date: extractPageDate(html), rows };
}

export function parseArtists(html: string): Parsed {
  const t = parseMainTable(html);
  if (!t.has("artist") || !t.has("streams", "total")) {
    throw new Error(`artists: unexpected headers ${JSON.stringify(t.headers)}`);
  }
  // kworb publishes artist figures in millions with decimals ("146,108.1" = 146.1 billion).
  // Detect that from the first rows so the parser keeps working if kworb switches to full numbers.
  const sample = t.rows.slice(0, 20).map((r) => t.text(r, "streams", "total") ?? "");
  const unit = sample.some((v) => /\.\d/.test(v)) ? 1e6 : 1;
  const num = (v: string | null) => {
    const n = parseNum(v);
    return n == null ? null : Math.round(n * unit);
  };
  const rows: ArtistRow[] = [];
  t.rows.forEach((row, i) => {
    const cell = t.cell(row, "artist");
    const total = num(t.text(row, "streams", "total"));
    if (!cell || total == null) return;
    const c = parseCreditCell(t.$, cell);
    const artist = c.artists[0] ?? null;
    if (!artist) return;
    rows.push({
      rank: parseNum(t.text(row, "pos", "rank", "")) ?? i + 1,
      artist,
      totalStreams: total,
      dailyStreams: num(t.text(row, "daily")),
      leadStreams: num(t.text(row, "aslead", "lead")),
      soloStreams: num(t.text(row, "solo")),
      featureStreams: num(t.text(row, "asfeature", "feature", "feat")),
    });
  });
  return { kind: "artists", date: extractPageDate(html), rows };
}

export function parseListeners(html: string): Parsed {
  const t = parseMainTable(html);
  if (!t.has("artist") || !t.has("listeners")) {
    throw new Error(`listeners: unexpected headers ${JSON.stringify(t.headers)}`);
  }
  const rows: ListenerRow[] = [];
  t.rows.forEach((row, i) => {
    const cell = t.cell(row, "artist");
    const listeners = parseNum(t.text(row, "listeners"));
    if (!cell || listeners == null) return;
    const artist = parseCreditCell(t.$, cell).artists[0];
    if (!artist) return;
    rows.push({
      artist,
      rank: parseNum(t.text(row, "", "pos", "rank")) ?? i + 1,
      listeners,
      dailyChange: parseNum(t.text(row, "dailyplusminus", "dailyplus", "daily", "change")),
      peakRank: parseNum(t.text(row, "peak", "pk")),
      peakListeners: parseNum(t.text(row, "pklisteners", "peaklisteners")),
    });
  });
  return { kind: "listeners", date: extractPageDate(html), rows };
}

export function parseChart(html: string, country: string, chartType: "daily" | "weekly"): Parsed {
  const t = parseMainTable(html);
  if (!t.has(...CREDIT_KEYS) || !t.has("pos")) {
    throw new Error(`chart ${country}/${chartType}: unexpected headers ${JSON.stringify(t.headers)}`);
  }
  const rows: ChartRow[] = [];
  for (const row of t.rows) {
    const cell = t.cell(row, ...CREDIT_KEYS);
    const position = parseNum(t.text(row, "pos"));
    if (!cell || position == null) continue;
    const pc = t.text(row, "pplus", "p", "change");
    rows.push({
      ...toCredit(parseCreditCell(t.$, cell)),
      position,
      positionChange: pc ? pc.replace(/[−–]/g, "-") : null,
      chartRuns: parseNum(t.text(row, "days", "wks", "weeks")),
      peak: parseNum(t.text(row, "pk", "peak")),
      timesAtPeak: parseTimes(t.text(row, "x")),
      streams: parseNum(t.text(row, "streams")),
      streamsChange: parseNum(t.text(row, "streamsplus")),
      sevenDay: parseNum(t.text(row, "7day")),
      sevenDayChange: parseNum(t.text(row, "7dayplus")),
      totalStreams: parseNum(t.text(row, "total")),
    });
  }
  return { kind: "chart", country, chartType, date: extractPageDate(html), rows };
}

export function parseChartTotals(html: string, country: string, chartType: "daily" | "weekly"): Parsed {
  const t = parseMainTable(html);
  if (!t.has(...CREDIT_KEYS)) {
    throw new Error(`totals ${country}/${chartType}: unexpected headers ${JSON.stringify(t.headers)}`);
  }
  const rows: ChartTotalRow[] = [];
  for (const row of t.rows) {
    const cell = t.cell(row, ...CREDIT_KEYS);
    if (!cell) continue;
    rows.push({
      ...toCredit(parseCreditCell(t.$, cell)),
      chartRuns: parseNum(t.text(row, "days", "wks", "weeks")),
      top10Runs: parseNum(t.text(row, "t10", "top10")),
      peak: parseNum(t.text(row, "pk", "peak")),
      timesAtPeak: parseTimes(t.text(row, "x")),
      peakStreams: parseNum(t.text(row, "pkstreams", "peakstreams")),
      totalStreams: parseNum(t.text(row, "total", "streams")),
    });
  }
  return { kind: "chartTotals", country, chartType, date: extractPageDate(html), rows };
}

/** A "most streamed songs released in <year / era>" page: same layout as songs.html. */
export function parseReleases(html: string, yearFrom: number, yearTo: number): Parsed {
  const songs = parseSongs(html);
  if (songs.kind !== "songs") throw new Error("releases: unexpected parse result");
  return { kind: "releases", yearFrom, yearTo, date: songs.date, rows: songs.rows };
}

/** albums.html: "Artist - <a href="/spotify/artist/<id>_albums.html">Album</a>", streams, daily. */
export function parseAlbums(html: string): Parsed {
  const t = parseMainTable(html);
  if (!t.has(...CREDIT_KEYS) || !t.has("streams", "total")) {
    throw new Error(`albums: unexpected headers ${JSON.stringify(t.headers)}`);
  }
  const rows: AlbumRow[] = [];
  t.rows.forEach((row, i) => {
    const cell = t.cell(row, ...CREDIT_KEYS);
    const total = parseNum(t.text(row, "streams", "total"));
    if (!cell || total == null) return;
    const link = t.$(cell).find("a").first();
    const text = t.$(cell).text().replace(/\s+/g, " ").trim();
    let title = link.length ? link.text().trim() : "";
    let artistName = "";
    if (title && text.endsWith(title)) {
      artistName = text.slice(0, text.length - title.length).replace(/\s+-\s*$/, "").trim();
    } else {
      const split = text.indexOf(" - ");
      if (split < 0) return;
      artistName = text.slice(0, split).trim();
      title = text.slice(split + 3).trim();
    }
    if (!title || !artistName) return;
    const id = (link.attr("href") ?? "").match(/artist\/([A-Za-z0-9]{10,32})_/)?.[1] ?? null;
    rows.push({
      rank: parseNum(t.text(row, "pos", "rank", "")) ?? i + 1,
      artistId: id,
      artistName,
      title,
      totalStreams: total,
      dailyStreams: parseNum(t.text(row, "daily")),
    });
  });
  return { kind: "albums", date: extractPageDate(html), rows };
}

/**
 * kworb's songs-by-release-year pages: eras before 2010, then one page per year.
 * The pre-1960 page is stored as 1900-1959.
 */
export function releasePages(currentYear = new Date().getUTCFullYear()): { slug: string; from: number; to: number }[] {
  const pages = [
    { slug: "1950", from: 1900, to: 1959 },
    { slug: "1960", from: 1960, to: 1969 },
    { slug: "1970", from: 1970, to: 1979 },
    { slug: "1980", from: 1980, to: 1989 },
    { slug: "1990", from: 1990, to: 1999 },
    { slug: "2000", from: 2000, to: 2004 },
    { slug: "2005", from: 2005, to: 2009 },
  ];
  for (let y = 2010; y <= currentYear; y++) pages.push({ slug: String(y), from: y, to: y });
  return pages;
}

export interface SourceOptions {
  countries: string[];
  /** Countries whose *_totals pages are scraped (they are large). */
  totalsCountries: string[];
}

export function buildSources(opts: SourceOptions): Source[] {
  const sources: Source[] = [
    { id: "artists", url: `${KWORB_BASE}artists.html`, priority: 3, parse: parseArtists },
    { id: "listeners", url: `${KWORB_BASE}listeners.html`, priority: 3, parse: parseListeners },
    // songs.html has no links, so it runs after the pages that carry Spotify IDs (see store.ts).
    { id: "songs", url: `${KWORB_BASE}songs.html`, priority: 4, parse: parseSongs },
    { id: "albums", url: `${KWORB_BASE}albums.html`, priority: 3, parse: parseAlbums },
  ];
  // Release-year pages are text-only like songs.html, so they also run after the linked pages.
  for (const page of releasePages()) {
    sources.push({
      id: `released:${page.slug}`,
      url: `${KWORB_BASE}songs_${page.slug}.html`,
      priority: 4,
      parse: (html) => parseReleases(html, page.from, page.to),
    });
  }
  const countries = ["global", ...opts.countries.filter((c) => c !== "global")];
  for (const c of countries) {
    for (const type of ["daily", "weekly"] as const) {
      sources.push({
        id: `chart:${c}:${type}`,
        url: `${KWORB_BASE}country/${c}_${type}.html`,
        priority: c === "global" ? 1 : 5,
        parse: (html) => parseChart(html, c, type),
      });
    }
  }
  for (const c of opts.totalsCountries) {
    for (const type of ["daily", "weekly"] as const) {
      sources.push({
        id: `totals:${c}:${type}`,
        url: `${KWORB_BASE}country/${c}_${type}_totals.html`,
        priority: c === "global" ? 2 : 6,
        parse: (html) => parseChartTotals(html, c, type),
      });
    }
  }
  return sources.sort((a, b) => a.priority - b.priority);
}

export function defaultSourceOptions(): SourceOptions {
  const countries = (process.env.SCRAPE_COUNTRIES ?? "us,gb,ca,au,de,fr,es,it,br,mx,jp,in,se,nl,ph")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const totalsCountries = (process.env.SCRAPE_TOTALS_COUNTRIES ?? "global,us,gb")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return { countries, totalsCountries };
}
