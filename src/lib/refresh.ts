import { prisma } from "@/lib/db";
import { runScrape, type RunOptions } from "@/lib/scraper/run";
import { clearAnswerCache } from "@/lib/query";
import { invalidateIndex } from "@/lib/query/resolve";

/** Run a scrape and drop every cache that depends on the data. */
export async function refreshData(opts: RunOptions = {}) {
  const summary = await runScrape(prisma, opts);
  invalidateIndex();
  clearAnswerCache();
  return summary;
}

export function bearer(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : null;
}
