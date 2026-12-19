import { NextResponse } from "next/server";
import { bearer, refreshData } from "@/lib/refresh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Refresh endpoint for an external scheduler. Send `Authorization: Bearer $CRON_SECRET`. The daily refresh normally runs as a GitHub Action (.github/workflows/refresh.yml). */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || bearer(req) !== secret) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const summary = await refreshData({ force: true });
  return NextResponse.json(summary, { status: summary.ok ? 200 : 502 });
}
