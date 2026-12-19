/**
 * Long-running daily refresh worker for self-hosted deployments.
 * (When hosting on Netlify or Vercel, the GitHub Action in .github/workflows/refresh.yml does this instead.)
 *
 *   npm run scheduler            # REFRESH_CRON, default "20 14 * * *" (UTC)
 */
import "./load-env";
import cron from "node-cron";
import { prisma } from "@/lib/db";
import { runScrape } from "@/lib/scraper/run";
import { logger } from "@/lib/logger";

const log = logger("scheduler");
const expr = process.env.REFRESH_CRON || "20 14 * * *";

if (!cron.validate(expr)) {
  log.error("invalid REFRESH_CRON", { expr });
  process.exit(1);
}

async function refresh() {
  try {
    const s = await runScrape(prisma, { force: true });
    log.info("refresh complete", { ok: s.ok, failed: s.failed });
  } catch (e) {
    log.error("refresh crashed", { error: (e as Error).message });
  }
}

cron.schedule(expr, refresh, { timezone: "UTC" });
log.info("scheduler started", { cron: expr, timezone: "UTC" });
if (process.argv.includes("--now")) void refresh();
