import type { PrismaClient } from "@prisma/client";
import { logger } from "@/lib/logger";
import { fetchKworb } from "./http";
import { buildSources, defaultSourceOptions, type Source } from "./sources";
import { dedupeReleases, pruneHistory, reconcileSyntheticTracks, storeParsed, updateYearlyStreams } from "./store";

const log = logger("scraper");

export interface RunOptions {
  /** Only run sources whose id starts with one of these prefixes (e.g. ["songs", "chart:global"]). */
  only?: string[];
  /** Ignore the on-disk HTML cache and refetch everything. */
  force?: boolean;
  sources?: Source[];
}

export interface RunSummary {
  ok: number;
  failed: number;
  results: { id: string; status: "ok" | "error"; rows: number; date?: string; error?: string }[];
}

let running: Promise<RunSummary> | null = null;

/** Scrape every registered kworb source and upsert it. Concurrent calls share one run. */
export function runScrape(db: PrismaClient, opts: RunOptions = {}): Promise<RunSummary> {
  if (running) return running;
  running = doRun(db, opts).finally(() => {
    running = null;
  });
  return running;
}

export function isScrapeRunning() {
  return running !== null;
}

async function doRun(db: PrismaClient, opts: RunOptions): Promise<RunSummary> {
  let sources = opts.sources ?? buildSources(defaultSourceOptions());
  if (opts.only?.length) sources = sources.filter((s) => opts.only!.some((p) => s.id.startsWith(p)));
  log.info("starting scrape", { sources: sources.length });
  const summary: RunSummary = { ok: 0, failed: 0, results: [] };

  for (const src of sources) {
    const run = await db.scrapeRun.create({ data: { source: src.id, url: src.url, status: "running" } });
    try {
      const html = await fetchKworb(src.url, { maxAgeMs: opts.force ? 0 : undefined });
      const parsed = src.parse(html);
      if (parsed.rows.length === 0) throw new Error("page parsed to zero rows");
      const { date, rows } = await storeParsed(db, parsed);
      await db.scrapeRun.update({
        where: { id: run.id },
        data: { status: "ok", finishedAt: new Date(), rows, dataDate: date },
      });
      summary.ok++;
      summary.results.push({ id: src.id, status: "ok", rows, date });
      log.info("stored", { source: src.id, rows, date });
    } catch (err) {
      const message = (err as Error).message;
      await db.scrapeRun.update({
        where: { id: run.id },
        data: { status: "error", finishedAt: new Date(), error: message.slice(0, 2000) },
      });
      summary.failed++;
      summary.results.push({ id: src.id, status: "error", rows: 0, error: message });
      log.error("source failed", { source: src.id, error: message });
    }
  }
  try {
    const merged = await reconcileSyntheticTracks(db);
    if (merged) log.info("linked songs to Spotify IDs", { merged });
  } catch (err) {
    log.warn("reconcile failed", { error: (err as Error).message });
  }
  try {
    const dupes = await dedupeReleases(db);
    if (dupes) log.info("removed duplicate release entries", { rows: dupes });
  } catch (err) {
    log.warn("release dedupe failed", { error: (err as Error).message });
  }
  try {
    const songs = await updateYearlyStreams(db);
    if (songs) log.info("counted yearly streams", { songs });
  } catch (err) {
    log.warn("yearly streams failed", { error: (err as Error).message });
  }
  try {
    const pruned = await pruneHistory(db);
    if (pruned) log.info("pruned old history", { rows: pruned });
  } catch (err) {
    log.warn("prune failed", { error: (err as Error).message });
  }
  log.info("scrape finished", { ok: summary.ok, failed: summary.failed });
  return summary;
}
