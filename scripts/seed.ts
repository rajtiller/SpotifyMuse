/**
 * First-run setup: populate the database so SpotifyMuse is useful immediately.
 *
 * 1. If the database is empty and a bundled snapshot exists (prisma/seed/snapshot.json.gz),
 *    import it — this works offline.
 * 2. Then scrape kworb.net live for the freshest data (skip with --offline).
 */
import "./load-env";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { prisma } from "@/lib/db";
import { runScrape } from "@/lib/scraper/run";
import { importSnapshot, type Snapshot } from "@/lib/snapshot";

async function main() {
  const offline = process.argv.includes("--offline");
  const file = path.join(process.cwd(), "prisma", "seed", "snapshot.json.gz");
  const count = await prisma.trackStat.count();

  if (count === 0 && fs.existsSync(file)) {
    console.log("Importing bundled snapshot…");
    const snap = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString("utf8")) as Snapshot;
    const n = await importSnapshot(prisma, snap);
    console.log(`Imported ${n} rows from snapshot taken ${snap.createdAt}.`);
  }

  if (offline) return;
  console.log("Scraping kworb.net (this takes a minute — requests are spaced out politely)…");
  const s = await runScrape(prisma);
  for (const r of s.results) console.log(`${r.status === "ok" ? "✓" : "✗"} ${r.id.padEnd(24)} ${r.status === "ok" ? `${r.rows} rows` : r.error}`);
  if (s.ok === 0 && count === 0 && !fs.existsSync(file)) {
    console.error("\nNo data could be loaded. Check that kworb.net is reachable and run `npm run scrape`.");
    process.exitCode = 1;
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
