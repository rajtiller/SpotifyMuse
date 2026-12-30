import { z } from "zod";

/**
 * The structured form of a question. Both the Claude parser and the rule-based
 * fallback parser produce a QueryPlan; the executor turns it into database
 * queries. Numbers in answers only ever come from the executor.
 */
export const INTENTS = [
  "top_tracks", // rank songs by all-time total or current daily streams (kworb songs.html)
  "top_artists", // rank artists by total streams, daily streams or monthly listeners
  "top_albums", // rank albums by all-time total or daily streams (kworb albums.html, top 200)
  "chart", // a market's daily or weekly chart, optionally filtered (new entries, entered top N, artist)
  "track_stats", // stats for specific tracks
  "artist_stats", // stats for specific artists
  "compare", // side-by-side comparison of 2+ artists or 2+ tracks
  "chart_records", // career chart records: most days/weeks on chart, most top-10 days, biggest peak day
  "movers", // biggest gainers / losers on a chart, or by monthly listeners
  "history", // how a track's or artist's numbers changed over time
  "count", // how many songs pass a threshold, or how many chart entries an artist has
  "clarify", // the question is too ambiguous to answer
  "unsupported", // outside what kworb data can answer
] as const;

export const METRICS = [
  "total_streams", // all-time Spotify streams
  "daily_streams", // streams on the latest day
  "monthly_listeners",
  "chart_streams", // streams on the chart period (day or week)
  "seven_day_streams", // last-7-days streams (daily charts)
  "chart_runs", // days (daily chart) or weeks (weekly chart) on chart
  "top10_runs", // days / weeks in the top 10
  "peak_streams", // biggest single chart day / week
  "position", // chart position
  "release_year", // when a song came out (kworb's songs-by-release-year lists); order asc = oldest first
] as const;

export const QueryPlanSchema = z.object({
  intent: z.enum(INTENTS),
  entityType: z.enum(["track", "artist", "album"]).describe("What is being ranked or described"),
  metric: z.enum(METRICS),
  country: z
    .string()
    .describe('kworb market code: "global" or a lowercase ISO 3166-1 alpha-2 code ("us", "gb" for the UK, "de", ...)'),
  chartType: z.enum(["daily", "weekly"]),
  date: z
    .string()
    .describe('"latest" (default; kworb\'s newest data, i.e. yesterday), "previous" (the snapshot before latest) or YYYY-MM-DD'),
  window: z.enum(["1d", "7d", "30d", "all"]).describe("Period for movers / history questions"),
  direction: z.enum(["gainers", "losers"]),
  limit: z.number().int().describe("How many rows to show, 1-100. Use 10 unless the question says otherwise."),
  singular: z.boolean().describe('True when the question asks for a single answer ("the most ...", "who has the highest ...")'),
  nth: z
    .number()
    .int()
    .nullable()
    .describe('The one place asked for in a ranking: 10 for "10th most streamed song", 2 for "second biggest". Null when no place is named'),
  order: z.enum(["desc", "asc"]),
  tracks: z
    .array(z.object({ title: z.string(), artist: z.string().nullable() }))
    .describe("Specific songs named in the question"),
  artists: z.array(z.string()).describe("Specific artists named in the question (excluding the filter artist)"),
  filters: z.object({
    artist: z.string().nullable().describe("Restrict results to songs by this artist"),
    minStreams: z.number().nullable(),
    maxStreams: z.number().nullable(),
    positionMax: z.number().int().nullable().describe("Only chart positions <= this (e.g. 10 for top 10)"),
    newEntriesOnly: z.boolean().describe("Only songs that are new on the chart (NEW / RE-entry)"),
    enteredTopN: z
      .number()
      .int()
      .nullable()
      .describe("Only songs that moved into the top N this period (new entries or climbers from outside N)"),
    releasedFrom: z
      .number()
      .int()
      .nullable()
      .describe('Only songs released in or after this year (e.g. 1980 for "from the 80s", 2016 for "from 2016")'),
    releasedTo: z
      .number()
      .int()
      .nullable()
      .describe('Only songs released in or before this year (e.g. 1989 for "from the 80s", 2016 for "from 2016")'),
    streamYear: z
      .number()
      .int()
      .nullable()
      .describe('Streams received during this calendar year ("most streams in 2027", "how many streams did X get in 2027")'),
  }),
  assumptions: z.array(z.string()).describe("Short notes on how an ambiguous question was interpreted"),
  clarification: z.string().nullable().describe("For intent=clarify/unsupported: the question to ask or the reason"),
});

export type QueryPlan = z.infer<typeof QueryPlanSchema>;

export function defaultPlan(overrides: Partial<QueryPlan> = {}): QueryPlan {
  return {
    intent: "top_tracks",
    entityType: "track",
    metric: "total_streams",
    country: "global",
    chartType: "daily",
    date: "latest",
    window: "1d",
    direction: "gainers",
    limit: 10,
    singular: false,
    nth: null,
    order: "desc",
    tracks: [],
    artists: [],
    filters: {
      artist: null,
      minStreams: null,
      maxStreams: null,
      positionMax: null,
      newEntriesOnly: false,
      enteredTopN: null,
      releasedFrom: null,
      releasedTo: null,
      streamYear: null,
    },
    assumptions: [],
    clarification: null,
    ...overrides,
  };
}

/** The furthest place "Nth most ..." questions can ask for. */
export const MAX_NTH = 1000;

/** Clamp and tidy a plan from any parser. */
export function sanitizePlan(p: QueryPlan): QueryPlan {
  const limit = Number.isFinite(p.limit) ? Math.min(100, Math.max(1, Math.round(p.limit))) : 10;
  const country = (p.country || "global").toLowerCase().trim();
  let { releasedFrom, releasedTo } = p.filters;
  if (releasedFrom != null && releasedTo != null && releasedFrom > releasedTo) [releasedFrom, releasedTo] = [releasedTo, releasedFrom];
  return {
    ...p,
    filters: { ...p.filters, releasedFrom: releasedFrom ?? null, releasedTo: releasedTo ?? null },
    limit,
    nth: p.nth != null && Number.isFinite(p.nth) && p.nth >= 1 ? Math.min(MAX_NTH, Math.round(p.nth)) : null,
    country: country === "uk" ? "gb" : country === "world" || country === "worldwide" ? "global" : country,
    date: /^\d{4}-\d{2}-\d{2}$/.test(p.date) || p.date === "previous" ? p.date : "latest",
    tracks: p.tracks.filter((t) => t.title.trim()).slice(0, 6),
    artists: p.artists.filter((a) => a.trim()).slice(0, 6),
    assumptions: p.assumptions.slice(0, 4),
  };
}

/** A previous turn, sent with follow-up questions so "what about the UK?" works. */
export interface TurnContext {
  question: string;
  plan: QueryPlan;
}
