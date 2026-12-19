import { NextResponse } from "next/server";
import { bearer, refreshData } from "@/lib/refresh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Daily refresh endpoint for Vercel Cron (see vercel.json). Vercel sends `Authorization: Bearer $CRON_SECRET`. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || bearer(req) !== secret) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const summary = await refreshData({ force: true });
  return NextResponse.json(summary, { status: summary.ok ? 200 : 502 });
}
