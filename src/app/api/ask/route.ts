import { NextResponse } from "next/server";
import { z } from "zod";
import { ask } from "@/lib/query";
import { QueryPlanSchema } from "@/lib/query/plan";
import { rateLimit } from "@/lib/ratelimit";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const log = logger("api/ask");

const Body = z.object({
  question: z.string().trim().min(2).max(400),
  context: z
    .array(z.object({ question: z.string().max(400), plan: QueryPlanSchema }))
    .max(6)
    .default([]),
  /** Optional pre-built plan (the compare page builds one directly). */
  plan: QueryPlanSchema.optional(),
});

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
  const rl = rateLimit(`ask:${ip}`);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many questions — please wait a moment." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rl.resetMs / 1000)) } },
    );
  }
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Please send a question between 2 and 400 characters." }, { status: 400 });
  }
  try {
    const answer = await ask(body.question, body.context, body.plan);
    return NextResponse.json(answer, { headers: { "X-RateLimit-Remaining": String(rl.remaining) } });
  } catch (e) {
    log.error("ask failed", { error: (e as Error).message, stack: (e as Error).stack });
    return NextResponse.json({ error: "Something went wrong answering that. Please try again." }, { status: 500 });
  }
}
