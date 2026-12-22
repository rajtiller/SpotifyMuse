import { NextResponse } from "next/server";
import { z } from "zod";
import { makeQuestions } from "@/lib/game/questions";
import { logger } from "@/lib/logger";

const log = logger("game");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  count: z.number().int().min(1).max(20),
  kinds: z.array(z.enum(["song", "artist", "number", "year"])).min(1),
  pool: z.enum(["all", "2010s", "2020s", "hits"]).default("all"),
});

/** Called by the game's room server when a host starts a game. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  try {
    const questions = await makeQuestions(parsed.data.count, parsed.data.kinds, parsed.data.pool);
    return NextResponse.json({ questions }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    log.error("game questions failed", { error: (err as Error).message });
    return NextResponse.json({ error: "Couldn't make questions" }, { status: 500 });
  }
}
