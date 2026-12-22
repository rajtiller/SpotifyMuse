import { describe, expect, it } from "vitest";
import { applyAction, createGame } from "@/game/engine";
import { parseAmount, scoreRound } from "@/game/scoring";
import type { GameAction, GameState, Question } from "@/game/types";
import { viewFor } from "@/game/view";

const q = (over: Partial<Question>): Question => ({
  id: "q1",
  kind: "number",
  prompt: "How many?",
  rule: "",
  mode: "closest",
  scoring: "rank",
  unit: "streams",
  target: null,
  constraint: null,
  asOf: "2026-12-20",
  answer: 1_000_000_000,
  best: null,
  ...over,
});

function run(state: GameState, ...actions: GameAction[]): GameState {
  for (const a of actions) {
    const r = applyAction(state, a);
    if (!r.ok) throw new Error(r.error);
    state = r.state;
  }
  return state;
}

describe("parseAmount", () => {
  it("reads shorthand and full numbers", () => {
    expect(parseAmount("2.1B")).toBe(2_100_000_000);
    expect(parseAmount("850m")).toBe(850_000_000);
    expect(parseAmount("1.5 billion")).toBe(1_500_000_000);
    expect(parseAmount("2,100,000,000")).toBe(2_100_000_000);
    expect(parseAmount("45k")).toBe(45_000);
    expect(parseAmount("2019")).toBe(2019);
    expect(parseAmount("lots")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
  });
});

describe("scoreRound", () => {
  it("ranks number guesses by ratio, ties share the better place", () => {
    const subs = {
      a: { text: "1.1B", value: 1.1e9, at: 0 },
      b: { text: "900M", value: 9e8, at: 0 },
      c: { text: "2B", value: 2e9, at: 0 },
      d: { text: "1B", value: 1e9, at: 0 },
    };
    const r = scoreRound(q({}), subs, [], ["a", "b", "c", "d", "e"]);
    const by = Object.fromEntries(r.map((x) => [x.playerId, x]));
    expect(by.d).toMatchObject({ rank: 1, points: 125, exact: true });
    // 1.1B (10% over) beats 900M (≈10.5% under by ratio).
    expect(by.a.rank).toBe(2);
    expect(by.b.rank).toBe(3);
    expect(by.c).toMatchObject({ rank: 4, points: 40 });
    expect(by.e).toMatchObject({ valid: false, points: 0, problem: "No answer" });
  });

  it("scores nothing for going over in a price-is-right round", () => {
    const r = scoreRound(q({ mode: "under" }), { a: { text: "1.2B", value: 1.2e9, at: 0 }, b: { text: "500M", value: 5e8, at: 0 } }, [], ["a", "b"]);
    expect(r.find((x) => x.playerId === "a")).toMatchObject({ valid: false, points: 0, problem: "Went over" });
    expect(r.find((x) => x.playerId === "b")).toMatchObject({ rank: 1, points: 100 });
  });

  it("uses the website's lookups for named songs", () => {
    const song = q({ kind: "song", target: 2e9, answer: null, mode: "over" });
    const r = scoreRound(
      song,
      { a: { text: "x", at: 0 }, b: { text: "y", at: 0 }, c: { text: "z", at: 0 } },
      [
        { playerId: "a", entry: 0, found: true, label: "A", value: 2.1e9 },
        { playerId: "b", entry: 0, found: true, label: "B", value: 1.9e9 },
        { playerId: "c", entry: 0, found: false, problem: "Couldn't find that song" },
      ],
      ["a", "b", "c"],
    );
    expect(r.map((x) => [x.playerId, x.points, x.problem ?? null])).toEqual([
      ["a", 100, null],
      ["b", 0, "Came in under"],
      ["c", 0, "Couldn't find that song"],
    ]);
  });

  it("scores year rounds by years off", () => {
    const year = q({ kind: "year", unit: "year", scoring: "accuracy", answer: 2019 });
    const r = scoreRound(year, { a: { text: "2019", value: 2019, at: 0 }, b: { text: "2017", value: 2017, at: 0 }, c: { text: "2010", value: 2010, at: 0 } }, [], ["a", "b", "c"]);
    expect(r.map((x) => x.points)).toEqual([100, 30, 0]);
  });
});

describe("engine", () => {
  const t = 1_000_000;
  const started = () => {
    let s = run(createGame("ABC"), { type: "JOIN", playerId: "h", name: "Host", now: t }, { type: "JOIN", playerId: "p", name: "Pat", now: t + 1 });
    s = run(s, { type: "START_GAME", playerId: "h", now: t + 2 });
    expect(s.phase).toBe("loading");
    return run(s, {
      type: "QUESTIONS_LOADED",
      gameId: s.gameId,
      questions: [q({ id: "n" }), q({ id: "s", kind: "song", target: 1e9, answer: null, best: { label: "Best", value: 1e9 } })],
      now: t + 3,
    });
  };

  it("only lets the host start and rejects duplicate names", () => {
    const s = run(createGame("ABC"), { type: "JOIN", playerId: "h", name: "Host", now: t }, { type: "JOIN", playerId: "p", name: "Pat", now: t });
    expect(applyAction(s, { type: "START_GAME", playerId: "p", now: t }).ok).toBe(false);
    expect(applyAction(s, { type: "JOIN", playerId: "z", name: "pat", now: t }).ok).toBe(false);
  });

  it("hides the answer and others' guesses until the reveal", () => {
    let s = started();
    s = run(s, { type: "SUBMIT", playerId: "h", text: "1.2B", now: t + 10 });
    const v = viewFor(s, "p");
    expect(v.question).not.toHaveProperty("answer");
    expect(JSON.stringify(v)).not.toContain("1.2B");
    expect(v.players.find((p) => p.id === "h")?.answered).toBe(true);
    s = run(s, { type: "SUBMIT", playerId: "p", text: "800M", now: t + 11 });
    expect(s.phase).toBe("reveal");
    expect(viewFor(s, "p").lastRound?.question.answer).toBe(1e9);
    expect(s.players.find((p) => p.id === "h")!.score).toBe(100);
  });

  it("waits for the website's lookup in song rounds, and ignores stale replies", () => {
    let s = started();
    s = run(s, { type: "SKIP_PHASE", playerId: "h", now: t + 5 }, { type: "NEXT_ROUND", playerId: "h", now: t + 6 });
    s = run(s, { type: "SUBMIT", playerId: "h", text: "Some Song", pickId: "id1", now: t + 7 }, { type: "TICK", now: t + 999_999 });
    expect(s.phase).toBe("judging");
    expect(run(s, { type: "RESOLVED", gameId: s.gameId - 1, roundIndex: 1, resolutions: [], now: t }).phase).toBe("judging");
    s = run(s, { type: "RESOLVED", gameId: s.gameId, roundIndex: 1, resolutions: [{ playerId: "h", entry: 0, found: true, label: "Some Song", value: 9e8 }], now: t + 8 });
    expect(s.phase).toBe("reveal");
    expect(s.history[1].results[0]).toMatchObject({ playerId: "h", rank: 1, points: 100 });
    s = run(s, { type: "NEXT_ROUND", playerId: "h", now: t + 9 });
    expect(s.phase).toBe("over");
  });

  it("refuses a number answer that isn't a number and answers after time", () => {
    const s = started();
    expect(applyAction(s, { type: "SUBMIT", playerId: "h", text: "a lot", now: t + 5 }).ok).toBe(false);
    expect(applyAction(s, { type: "SUBMIT", playerId: "h", text: "5M", now: t + 3 + 46_000 }).ok).toBe(false);
  });

  it("collects a list in song rounds, scores the best, and ends when everyone is done", () => {
    let s = started();
    s = run(s, { type: "SKIP_PHASE", playerId: "h", now: t + 5 }, { type: "NEXT_ROUND", playerId: "h", now: t + 6 });
    expect(s.settings.listMode).toBe(true);
    s = run(
      s,
      { type: "SUBMIT", playerId: "h", text: "Far Song", now: t + 7 },
      { type: "SUBMIT", playerId: "h", text: "Close Song", pickId: "c1", now: t + 8 },
      { type: "SUBMIT", playerId: "h", text: "Typo", now: t + 9 },
      { type: "REMOVE_ENTRY", playerId: "h", text: "Typo", now: t + 10 },
    );
    expect(applyAction(s, { type: "SUBMIT", playerId: "h", text: "far song!", now: t + 11 }).ok).toBe(false); // duplicate
    expect(s.submissions.h.entries?.map((e) => e.text)).toEqual(["Far Song", "Close Song"]);
    expect(viewFor(s, "p").players.find((p) => p.id === "h")).toMatchObject({ count: 2, done: false });
    expect(JSON.stringify(viewFor(s, "p"))).not.toContain("Close Song");
    s = run(s, { type: "SUBMIT", playerId: "p", text: "Pat Song", now: t + 12 }, { type: "SET_DONE", playerId: "h", done: true, now: t + 13 });
    expect(s.phase).toBe("answering"); // Pat isn't done yet
    s = run(s, { type: "SET_DONE", playerId: "p", done: true, now: t + 14 });
    expect(s.phase).toBe("judging");
    s = run(s, {
      type: "RESOLVED",
      gameId: s.gameId,
      roundIndex: 1,
      resolutions: [
        { playerId: "h", entry: 0, found: true, label: "Far Song", value: 3e9 },
        { playerId: "h", entry: 1, found: true, label: "Close Song", value: 1.02e9 },
        { playerId: "p", entry: 0, found: true, label: "Pat Song", value: 8e8 },
      ],
      now: t + 15,
    });
    const [hr, pr] = s.history[1].results;
    expect(hr).toMatchObject({ playerId: "h", label: "Close Song", rank: 1, points: 100 });
    expect(hr.entries?.map((e) => e.label)).toEqual(["Close Song", "Far Song"]);
    expect(pr).toMatchObject({ playerId: "p", rank: 2, points: 75 });
  });

  it("keeps one answer per player when listing is off", () => {
    let s = run(createGame("ABC"), { type: "JOIN", playerId: "h", name: "Host", now: t });
    s = run(s, { type: "UPDATE_SETTINGS", playerId: "h", settings: { listMode: false }, now: t }, { type: "START_GAME", playerId: "h", now: t });
    s = run(s, { type: "QUESTIONS_LOADED", gameId: s.gameId, questions: [q({ kind: "song", target: 1e9, answer: null })], now: t });
    s = run(s, { type: "JOIN", playerId: "p", name: "Pat", now: t }, { type: "SUBMIT", playerId: "h", text: "One", now: t + 1 }, { type: "SUBMIT", playerId: "h", text: "Two", now: t + 2 });
    expect(s.submissions.h.entries?.map((e) => e.text)).toEqual(["Two"]);
  });

  it("lets the host pick a song pool and ignores unknown ones", () => {
    let s = run(createGame("ABC"), { type: "JOIN", playerId: "h", name: "Host", now: t });
    expect(s.settings.pool).toBe("all");
    s = run(s, { type: "UPDATE_SETTINGS", playerId: "h", settings: { pool: "2010s" }, now: t });
    expect(s.settings.pool).toBe("2010s");
    s = run(s, { type: "UPDATE_SETTINGS", playerId: "h", settings: { pool: "1990s" as never }, now: t });
    expect(s.settings.pool).toBe("2010s");
  });

  it("applies quick kind toggles to the current list", () => {
    let s = run(createGame("ABC"), { type: "JOIN", playerId: "h", name: "Host", now: t });
    s = run(
      s,
      { type: "UPDATE_SETTINGS", playerId: "h", settings: {}, toggleKind: "number", now: t },
      { type: "UPDATE_SETTINGS", playerId: "h", settings: {}, toggleKind: "year", now: t },
    );
    expect(s.settings.kinds).toEqual(["song", "artist"]);
  });

  it("passes hosting on when the host leaves", () => {
    const s = run(started(), { type: "LEAVE", playerId: "h", now: t + 5 });
    expect(s.hostId).toBe("p");
  });
});
