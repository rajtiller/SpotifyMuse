import { describe, expect, it } from "vitest";
import { parseWithRules } from "@/lib/query/rule-parser";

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
