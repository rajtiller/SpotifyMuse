/**
 * Scrape kworb.net and upsert into the database.
 *
 *   npm run scrape                       # all sources
 *   npm run scrape -- --only songs,chart:global
 *   npm run scrape -- --force            # ignore the 30-minute HTML cache
 */
import "./load-env";
import { prisma } from "@/lib/db";
import { runScrape } from "@/lib/scraper/run";

async function main() {
  const args = process.argv.slice(2);
  const onlyIdx = args.indexOf("--only");
  const only = onlyIdx >= 0 ? args[onlyIdx + 1]?.split(",") : undefined;
  const force = args.includes("--force");
  const summary = await runScrape(prisma, { only, force });
  for (const r of summary.results) {
    console.log(`${r.status === "ok" ? "✓" : "✗"} ${r.id.padEnd(24)} ${r.status === "ok" ? `${r.rows} rows (${r.date})` : r.error}`);
  }
  console.log(`\n${summary.ok} sources stored, ${summary.failed} failed.`);
  process.exitCode = summary.ok === 0 ? 1 : 0;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
