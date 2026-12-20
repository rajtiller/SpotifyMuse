import { NextResponse } from "next/server";
import { z } from "zod";
import { ask } from "@/lib/query";
import { defaultPlan, QueryPlanSchema, type QueryPlan } from "@/lib/query/plan";
import { rateLimit } from "@/lib/ratelimit";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const log = logger("api/ask");

/**
 * Plans saved by an older version of the page may lack newer fields: fill them
 * from the defaults, and drop any plan that still doesn't fit.
 */
const LenientPlan = z.unknown().transform((raw, ctx): QueryPlan => {
  const base = defaultPlan();
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const filters = (obj.filters && typeof obj.filters === "object" ? obj.filters : {}) as Record<string, unknown>;
  const parsed = QueryPlanSchema.safeParse({ ...base, ...obj, filters: { ...base.filters, ...filters } });
  if (!parsed.success) {
    ctx.addIssue({ code: "custom", message: "invalid plan" });
    return z.NEVER;
  }
  return parsed.data;
});

const Body = z.object({
  question: z.string().trim().min(2).max(400),
  context: z
    .array(z.unknown())
    .max(6)
    .default([])
    .transform((turns) =>
      turns.flatMap((t) => {
        const r = z.object({ question: z.string().max(400), plan: LenientPlan }).safeParse(t);
        return r.success ? [r.data] : [];
      }),
    ),
  /** Optional pre-built plan (the compare page builds one directly). */
  plan: LenientPlan.optional(),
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
