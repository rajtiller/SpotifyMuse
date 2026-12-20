import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseAlbums, parseArtists, parseChart, parseChartTotals, parseListeners, parseReleases, parseSongs, releasePages } from "@/lib/scraper/sources";
import { extractPageDate, headerKey, parseNum } from "@/lib/scraper/parse";

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures", `${name}.html`), "utf8");

describe("parse helpers", () => {
  it("parses kworb numbers", () => {
    expect(parseNum("5,727,635,948")).toBe(5727635948);
    expect(parseNum("+496,127")).toBe(496127);
    expect(parseNum("-137,449")).toBe(-137449);
    expect(parseNum("146,108.1")).toBe(146108.1);
    expect(parseNum("=")).toBeNull();
    expect(parseNum("NEW")).toBeNull();
    expect(parseNum("")).toBeNull();
  });
  it("normalises headers", () => {
    expect(headerKey("Streams+")).toBe("streamsplus");
    expect(headerKey("7Day+")).toBe("7dayplus");
    expect(headerKey("Daily +/-")).toBe("dailyplusminus");
    expect(headerKey("(x?)")).toBe("x");
    expect(headerKey("#")).toBe("");
  });
  it("reads the chart date from the page title", () => {
    expect(extractPageDate(fixture("country_global_daily"))).toBe("2026-12-17");
  });
  it("uses the end date of a totals page's range", () => {
    expect(extractPageDate(fixture("country_global_daily_totals"))).toBe("2026-12-17");
  });
});

describe("songs.html", () => {
  const p = parseSongs(fixture("songs"));
  it("parses plain-text credits", () => {
    if (p.kind !== "songs") throw new Error();
    expect(p.rows.length).toBe(30);
    expect(p.rows[0]).toMatchObject({ title: "Blinding Lights", artistName: "The Weeknd", totalStreams: 5727635948, dailyStreams: 1378222, rank: 1 });
    expect(p.rows[0].trackId).toMatch(/^x/); // synthetic until linked to a Spotify ID
  });
});

describe("artists.html", () => {
  it("converts millions to full numbers", () => {
    const p = parseArtists(fixture("artists"));
    if (p.kind !== "artists") throw new Error();
    expect(p.rows[0]).toMatchObject({
      artist: { id: "3TVXtAsR1Inumwj472S9r4", name: "Drake" },
      totalStreams: 146_108_100_000,
      dailyStreams: 61_064_000,
    });
  });
});

describe("listeners.html", () => {
  it("parses monthly listeners", () => {
    const p = parseListeners(fixture("listeners"));
    if (p.kind !== "listeners") throw new Error();
    expect(p.rows[0]).toMatchObject({ artist: { name: "Justin Bieber" }, rank: 1, listeners: 126489371, dailyChange: 294497, peakRank: 1, peakListeners: 146972758 });
    expect(p.rows[1].dailyChange).toBeLessThan(0);
  });
});

describe("charts", () => {
  it("parses a daily chart with IDs, features and change markers", () => {
    const p = parseChart(fixture("country_global_daily"), "global", "daily");
    if (p.kind !== "chart") throw new Error();
    expect(p.date).toBe("2026-12-17");
    expect(p.rows[0]).toMatchObject({
      trackId: "2FRnf9qhLbvw8fu4IBXx78",
      title: "Last Christmas",
      artistName: "Wham!",
      position: 1,
      positionChange: "=",
      chartRuns: 610,
      peak: 1,
      timesAtPeak: 18,
      streams: 7022550,
      streamsChange: 496127,
      sevenDay: 47660861,
    });
    const feat = p.rows.find((r) => r.artists.length > 1)!;
    expect(feat.title).not.toMatch(/w\//);
  });
  it("parses a weekly chart", () => {
    const p = parseChart(fixture("country_global_weekly"), "global", "weekly");
    if (p.kind !== "chart") throw new Error();
    expect(p.rows[0].chartRuns).toBe(94);
    expect(p.rows[0].sevenDay).toBeNull();
  });
  it("parses chart totals", () => {
    const p = parseChartTotals(fixture("country_global_daily_totals"), "global", "daily");
    if (p.kind !== "chartTotals") throw new Error();
    expect(p.rows[0]).toMatchObject({ trackId: "0VjIjW4GlUZAMYd2vXMi3b", chartRuns: 2570, top10Runs: 446, peak: 1, timesAtPeak: 82, peakStreams: 8453567 });
  });
});

describe("release-year and album pages", () => {
  it("parses a songs-by-release-year page", () => {
    const p = parseReleases(fixture("songs_2010"), 2010, 2010);
    expect(p.kind).toBe("releases");
    if (p.kind !== "releases") return;
    expect(p.rows).toHaveLength(30);
    expect(p.rows[0]).toMatchObject({ title: "Just the Way You Are", artistName: "Bruno Mars", totalStreams: 3616753938 });
    expect(p.yearFrom).toBe(2010);
  });
  it("lists era pages before 2010 and one page per year after", () => {
    const pages = releasePages(2026);
    expect(pages[0]).toEqual({ slug: "1950", from: 1900, to: 1959 });
    expect(pages.find((x) => x.slug === "2005")).toEqual({ slug: "2005", from: 2005, to: 2009 });
    expect(pages.at(-1)).toEqual({ slug: "2026", from: 2026, to: 2026 });
  });
  it("parses albums with the artist link", () => {
    const p = parseAlbums(fixture("albums"));
    if (p.kind !== "albums") throw new Error("wrong kind");
    expect(p.rows).toHaveLength(30);
    expect(p.rows[0]).toMatchObject({
      rank: 1,
      title: "+-=÷×",
      artistName: "Ed Sheeran",
      artistId: "6eUKZXaKkcviH0Ku9w2n3V",
      totalStreams: 38322090691,
    });
  });
});
