import { beforeEach, describe, expect, it, vi } from "vitest";

const song = (title: string) => ({ title, titleKey: title.toLowerCase(), artistName: "Korn" });
const db = vi.hoisted(() => ({
  trackArtist: { findMany: vi.fn() },
  trackStat: { aggregate: vi.fn(), findMany: vi.fn() },
  songRelease: { findMany: vi.fn(), groupBy: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { artistSongs } from "@/lib/query/artist-songs";

describe("artistSongs", () => {
  beforeEach(() => {
    db.trackArtist.findMany.mockResolvedValue([{ trackId: "a" }, { trackId: "b" }, { trackId: "c" }]);
    db.trackStat.aggregate.mockResolvedValue({ _max: { date: "2026-12-17" } });
    db.trackStat.findMany.mockImplementation(async (args: { include?: unknown }) =>
      args.include
        ? [{ trackId: "a", date: "2026-12-17", totalStreams: 900e6, dailyStreams: 5, track: song("Freak On a Leash") }]
        : [{ totalStreams: 2e9 }, { totalStreams: 900e6 }],
    );
    db.songRelease.groupBy.mockResolvedValue([
      { yearFrom: 1990, yearTo: 1999, _count: 990, _min: { totalStreams: 168e6 } },
      { yearFrom: 2010, yearTo: 2010, _count: 400, _min: { totalStreams: 300e6 } },
    ]);
  });
  const release = (trackId: string, title: string, totalStreams: number, date = "2026-12-17") => ({ trackId, date, totalStreams, dailyStreams: 1, yearFrom: 1990, yearTo: 1999, track: song(title) });

  it("adds songs that are only in the release-year lists, most streamed first", async () => {
    db.songRelease.findMany.mockResolvedValue([release("b", "Blind", 350e6), release("a", "Freak On a Leash", 900e6), release("c", "Got the Life", 410e6)]);
    const { songs } = await artistSongs("korn");
    expect(songs.map((s) => [s.title, s.allTime])).toEqual([["Freak On a Leash", 2], ["Got the Life", null], ["Blind", null]]);
  });
  it("counts one song with two IDs once, but keeps different versions", async () => {
    db.songRelease.findMany.mockResolvedValue([release("b", "Freak On a Leash", 899e6), release("c", "Freak On a Leash", 200e6)]);
    const { songs } = await artistSongs("korn");
    expect(songs.map((s) => s.total)).toEqual([900e6, 200e6]);
  });
  it("uses the newer numbers when one list is behind, and never labels old daily streams as new", async () => {
    db.songRelease.findMany.mockResolvedValue([release("a", "Freak On a Leash", 905e6, "2026-12-19"), release("b", "Blind", 350e6, "2026-12-18")]);
    const { songs, date } = await artistSongs("korn");
    expect(date).toBe("2026-12-19");
    expect(songs.map((s) => [s.title, s.total, s.daily, s.allTime])).toEqual([["Freak On a Leash", 905e6, 1, 2], ["Blind", 350e6, null, null]]);
  });
  it("only calls the lists complete above the smallest song of a full list", async () => {
    db.songRelease.findMany.mockResolvedValue([]);
    expect((await artistSongs("korn")).completeAbove).toBe(168e6);
  });
});
