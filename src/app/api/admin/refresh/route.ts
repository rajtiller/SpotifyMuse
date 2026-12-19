import { NextResponse } from "next/server";
import { z } from "zod";
import { bearer, refreshData } from "@/lib/refresh";
import { isScrapeRunning } from "@/lib/scraper/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({
  only: z.array(z.string()).optional(),
  force: z.boolean().default(true),
  wait: z.boolean().default(true),
});

/**
 * Force a data refresh.
 *   curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
 *        -d '{"only":["songs"],"wait":true}' http://localhost:3000/api/admin/refresh
 */
export async function POST(req: Request) {
  const token = process.env.ADMIN_TOKEN;
  if (!token || token === "change-me" || bearer(req) !== token) {
    return NextResponse.json({ error: "Unauthorized. Set ADMIN_TOKEN and send it as a Bearer token." }, { status: 401 });
  }
  const body = Body.parse(await req.json().catch(() => ({})));
  if (isScrapeRunning()) return NextResponse.json({ status: "already running" }, { status: 409 });
  const run = refreshData({ only: body.only, force: body.force });
  if (!body.wait) {
    run.catch(() => {});
    return NextResponse.json({ status: "started" }, { status: 202 });
  }
  return NextResponse.json(await run);
}
