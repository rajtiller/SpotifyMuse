import { describe, expect, it } from "vitest";
import { detectNth, parseWithRules } from "@/lib/query/rule-parser";

const p = (q: string) => parseWithRules(q);

describe("rule-based parser", () => {
  it.each([
    ["What is the most streamed song of all time on Spotify?", { intent: "top_tracks", metric: "total_streams", singular: true }],
    ["Who has the highest daily streams right now?", { intent: "top_artists", metric: "daily_streams" }],
    ["How many streams does Blinding Lights have and how many does it get per day?", { intent: "track_stats" }],
    ["Which songs entered the global top 10 this week?", { intent: "chart", chartType: "weekly" }],
    ["Compare the total streams of Taylor Swift and Drake", { intent: "compare", artists: ["Taylor Swift", "Drake"] }],
    ["Top 10 songs by daily streams in the US yesterday", { intent: "chart", country: "us", limit: 10 }],
    ["What song has spent the most days on the global daily chart?", { intent: "chart_records", metric: "chart_runs" }],
    ["Show me the biggest gainers in the last 7 days", { intent: "movers", window: "7d", direction: "gainers" }],
    ["Artist with the most monthly listeners right now", { intent: "top_artists", metric: "monthly_listeners" }],
    ["Which artists gained the most monthly listeners today?", { intent: "movers", metric: "monthly_listeners" }],
    ["How many songs have over 3 billion streams?", { intent: "count" }],
    ["Top songs by Taylor Swift", { intent: "top_tracks" }],
    ["What's the revenue of Drake?", { intent: "unsupported" }],
  ])("%s", (q, expected) => {
    expect(p(q)).toMatchObject(expected);
  });

  it("extracts entities and filters", () => {
    expect(p("How many streams does Blinding Lights have?").tracks[0].title).toBe("Blinding Lights");
    expect(p("Which songs entered the global top 10 this week?").filters.enteredTopN).toBe(10);
    expect(p("How many songs have over 3 billion streams?").filters.minStreams).toBe(3e9);
    expect(p("Top songs by Taylor Swift").filters.artist).toBe("Taylor Swift");
    expect(p("Top 10 songs by daily streams in the US yesterday").filters.artist).toBeNull();
  });

  it("carries context into follow-ups", () => {
    const first = p("Top 10 songs by daily streams in the US yesterday");
    const follow = parseWithRules("What about the UK?", [{ question: "x", plan: first }]);
    expect(follow).toMatchObject({ intent: "chart", country: "gb", limit: 10 });
    const cmp = p("Compare Taylor Swift and Drake");
    const follow2 = parseWithRules("what about monthly listeners?", [{ question: "x", plan: cmp }]);
    expect(follow2.intent).toBe("compare");
  });
});

describe("release years and albums", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  it.each([
    ["Most streamed songs from 2016", { from: 2016, to: 2016 }],
    ["biggest 80s songs", { from: 1980, to: 1989 }],
    ["top songs of the 1990s", { from: 1990, to: 1999 }],
    ["hits from the nineties", { from: 1990, to: 1999 }],
    ["songs released before 1970", { from: null, to: 1969 }],
    ["songs released since 2020", { from: 2020, to: null }],
    ["most streamed songs from 2010 to 2015", { from: 2010, to: 2015 }],
    ["top songs of the 2010s", { from: 2010, to: 2019 }],
  ])("detects the release range in %s", async (q, range) => {
    const { detectRelease } = await import("@/lib/query/rule-parser");
    expect(detectRelease(q, now)).toEqual(range);
  });
  it("does not read stream counts or dates as years", async () => {
    const { detectRelease } = await import("@/lib/query/rule-parser");
    expect(detectRelease("How many songs have over 3 billion streams?", now)).toBeNull();
    expect(detectRelease("Global chart on 2026-12-01", now)).toBeNull();
  });
  it("asks for the oldest songs over a billion", () => {
    expect(p("waht are the oldest songs with over a billion streams")).toMatchObject({
      intent: "top_tracks",
      metric: "release_year",
      order: "asc",
      filters: { minStreams: 1e9 },
    });
  });
  it("counts songs from a year over a threshold", () => {
    expect(p("How many songs from 2024 have over 1 billion streams?")).toMatchObject({
      intent: "count",
      filters: { releasedFrom: 2024, releasedTo: 2024, minStreams: 1e9 },
    });
  });
  it("keeps the year out of the artist filter", () => {
    expect(p("Most streamed songs from 2016").filters.artist).toBeNull();
    expect(p("Top songs from the 80s by Queen").filters).toMatchObject({ artist: "Queen", releasedFrom: 1980 });
  });
  it("answers when a song came out", () => {
    expect(p("When was Blinding Lights released?")).toMatchObject({
      intent: "track_stats",
      metric: "release_year",
      tracks: [{ title: "Blinding Lights", artist: null }],
    });
  });
  it("ranks albums", () => {
    expect(p("What are the most streamed albums?")).toMatchObject({ intent: "top_albums", entityType: "album" });
    expect(p("Taylor Swift's most streamed album").filters.artist).toBe("Taylor Swift");
    expect(p("Album sales of Adele").intent).toBe("unsupported");
  });
  it("switches the year in a follow-up", () => {
    const first = p("Most streamed songs from 2016");
    const next = parseWithRules("what about 2017?", [{ question: "Most streamed songs from 2016", plan: first }]);
    expect(next.filters).toMatchObject({ releasedFrom: 2017, releasedTo: 2017 });
  });
});

describe("streams within a year", () => {
  it("reads a year followed by a comma", async () => {
    const { detectRelease } = await import("@/lib/query/rule-parser");
    expect(detectRelease("in 2024, what song received the most streams", new Date("2026-12-22T00:00:00Z"))).toEqual({ from: 2024, to: 2024 });
  });
  it("asks for streams counted within the year", () => {
    const plan = p("in 2024, what song received the most streams");
    expect(plan).toMatchObject({ intent: "top_tracks", singular: true, filters: { streamYear: 2024, releasedFrom: 2024, releasedTo: 2024 } });
  });
  it("keeps release questions about releases", () => {
    expect(p("Most streamed songs released in 2024").filters.streamYear).toBeNull();
    expect(p("Most streamed songs from 2016").filters.streamYear).toBeNull();
  });
  it("separates the year from names", () => {
    expect(p("most streamed song by Drake in 2026").filters).toMatchObject({ artist: "Drake", streamYear: 2026 });
    expect(p("how many streams did Blinding Lights get in 2026")).toMatchObject({
      intent: "track_stats",
      tracks: [{ title: "Blinding Lights", artist: null }],
      filters: { streamYear: 2026 },
    });
    expect(p("Taylor Swift's most streamed songs in 2026").filters).toMatchObject({ artist: "Taylor Swift", streamYear: 2026 });
    expect(p("What is today's most streamed song?").filters.artist).toBeNull();
  });
});

describe("one place in a ranking", () => {
  it.each([
    ["What is Korn's 10th most streamed song, where Korn is a band?", { intent: "top_tracks", metric: "total_streams", nth: 10, singular: false, filters: { artist: "Korn" } }],
    ["What’s Korn’s tenth most-streamed song?", { nth: 10, filters: { artist: "Korn" } }],
    ["10th most streamed song by Drake", { intent: "top_tracks", nth: 10, filters: { artist: "Drake" } }],
    ["Who is the 5th most streamed artist?", { intent: "top_artists", nth: 5 }],
    ["artist with the third most monthly listeners", { intent: "top_artists", metric: "monthly_listeners", nth: 3 }],
    ["What song is 7th on the UK chart?", { intent: "chart", country: "gb", nth: 7 }],
    ["Number 5 song in the US", { intent: "chart", country: "us", nth: 5 }],
    ["Taylor Swift's 2nd most streamed album", { intent: "top_albums", nth: 2, filters: { artist: "Taylor Swift" } }],
    ["second most streamed song from 2016", { nth: 2, filters: { releasedFrom: 2016, releasedTo: 2016 } }],
  ])("%s", (q, expected) => {
    expect(p(q)).toMatchObject(expected);
  });
  it("does not see places in other questions", () => {
    for (const q of [
      "What is the most streamed song of all time on Spotify?",
      "Top 10 songs by daily streams in the US yesterday",
      "Which songs entered the global top 10 this week?",
      "Number one song in the UK",
      "How many streams does Seventh Heaven have?",
      "How many streams does 7 Seconds have?",
      "Most streamed songs from 2016",
    ]) {
      expect(detectNth(q)?.nth ?? 1, q).toBe(1);
    }
  });
  it("keeps or moves the place in follow-ups", () => {
    const plan = p("What is Korn's 10th most streamed song?");
    const turn = [{ question: "x", plan }];
    expect(parseWithRules("and the 3rd?", turn)).toMatchObject({ nth: 3, filters: { artist: "Korn" } });
    expect(parseWithRules("what about Drake?", turn)).toMatchObject({ nth: 10, filters: { artist: "Drake" } });
    expect(parseWithRules("show 20 songs", turn)).toMatchObject({ nth: null, limit: 20 });
  });
  it("reads one artist's single song as that artist's", () => {
    expect(p("most streamed song by Korn").filters.artist).toBe("Korn");
    expect(p("biggest song from the 80s").filters.artist).toBeNull();
  });
});
