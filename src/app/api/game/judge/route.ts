import { NextResponse } from "next/server";
import { z } from "zod";
import type { Question } from "@/game/types";
import { judge } from "@/lib/game/judge";
import { logger } from "@/lib/logger";

const log = logger("game");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  question: z.object({
    kind: z.enum(["song", "artist", "number", "year"]),
    unit: z.enum(["streams", "daily streams", "monthly listeners", "songs", "year"]),
    constraint: z
      .object({
        artistId: z.string().max(64).optional(),
        artistName: z.string().max(200).optional(),
        year: z.number().int().optional(),
        yearFrom: z.number().int().optional(),
        yearTo: z.number().int().optional(),
        hits: z.boolean().optional(),
      })
      .nullable(),
  }).passthrough(),
  guesses: z
    .array(
      z.object({ playerId: z.string().max(64), entry: z.number().int().min(0).max(100), text: z.string().max(200), pickId: z.string().max(64).optional() }),
    )
    .max(600),
});

/** Called by the game's room server: looks up the songs or artists players named. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  try {
    const resolutions = await judge(parsed.data.question as unknown as Question, parsed.data.guesses);
    return NextResponse.json({ resolutions }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    log.error("game judge failed", { error: (err as Error).message });
    return NextResponse.json({ error: "Couldn't check answers" }, { status: 500 });
  }
}
