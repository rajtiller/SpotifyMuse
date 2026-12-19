import { NextResponse } from "next/server";
import { findArtists, findTracks } from "@/lib/query/resolve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Autocomplete for the compare page: /api/suggest?q=tay&type=artist */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const type = url.searchParams.get("type") === "track" ? "track" : "artist";
  if (q.length < 2) return NextResponse.json([]);
  if (type === "artist") {
    const m = await findArtists(q, 6);
    return NextResponse.json(m.map((x) => ({ id: x.item.id, label: x.item.name })));
  }
  const m = await findTracks(q, null, 6);
  return NextResponse.json(m.map((x) => ({ id: x.item.id, label: x.item.title, sub: x.item.artistName })));
}
