import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { logger } from "@/lib/logger";

const log = logger("kworb-http");

export const KWORB_BASE = "https://kworb.net/spotify/";
export const USER_AGENT =
  "SpotifyMuseBot/1.0 (+https://github.com/rajtiller/SpotifyMuse; daily stats refresh, 1 request every few seconds)";

const CACHE_DIR = path.join(process.cwd(), ".cache", "kworb");
let lastRequestAt = 0;

export interface FetchOptions {
  /** Serve from the on-disk cache if the cached copy is younger than this (ms). 0 disables. */
  maxAgeMs?: number;
  /** Minimum gap between network requests (ms). */
  delayMs?: number;
  retries?: number;
}

function cachePath(url: string) {
  const h = crypto.createHash("sha1").update(url).digest("hex").slice(0, 16);
  const name = url.replace(KWORB_BASE, "").replace(/[^a-z0-9_.-]/gi, "_");
  return path.join(CACHE_DIR, `${name}.${h}.html`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch a kworb page politely: identifying User-Agent, a minimum delay between
 * requests, retries with backoff, conditional requests and an on-disk cache.
 */
export async function fetchKworb(url: string, opts: FetchOptions = {}): Promise<string> {
  const maxAgeMs = opts.maxAgeMs ?? 30 * 60 * 1000;
  const delayMs = opts.delayMs ?? Number(process.env.SCRAPE_DELAY_MS ?? 1500);
  const retries = opts.retries ?? 3;
  const file = cachePath(url);

  let cached: { body: string; mtime: number; etag?: string; lastModified?: string } | null = null;
  try {
    const [body, stat, meta] = await Promise.all([
      fs.readFile(file, "utf8"),
      fs.stat(file),
      fs.readFile(`${file}.json`, "utf8").then(JSON.parse).catch(() => ({})),
    ]);
    cached = { body, mtime: stat.mtimeMs, ...meta };
  } catch {
    /* no cache */
  }
  if (cached && maxAgeMs > 0 && Date.now() - cached.mtime < maxAgeMs) {
    log.debug("cache hit", { url });
    return cached.body;
  }

  for (let attempt = 0; ; attempt++) {
    const wait = lastRequestAt + delayMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    try {
      const headers: Record<string, string> = {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Encoding": "gzip, deflate, br",
      };
      if (cached?.etag) headers["If-None-Match"] = cached.etag;
      if (cached?.lastModified) headers["If-Modified-Since"] = cached.lastModified;

      const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
      if (res.status === 304 && cached) {
        const now = new Date();
        await fs.utimes(file, now, now).catch(() => {});
        log.debug("not modified", { url });
        return cached.body;
      }
      if (res.status === 404) throw Object.assign(new Error(`404 Not Found: ${url}`), { permanent: true });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      // kworb serves UTF-8 HTML
      const body = await res.text();
      await fs.mkdir(CACHE_DIR, { recursive: true });
      await fs.writeFile(file, body);
      await fs.writeFile(
        `${file}.json`,
        JSON.stringify({ etag: res.headers.get("etag") ?? undefined, lastModified: res.headers.get("last-modified") ?? undefined }),
      );
      log.info("fetched", { url, bytes: body.length });
      return body;
    } catch (err) {
      const e = err as Error & { permanent?: boolean };
      if (e.permanent || attempt >= retries) throw e;
      const backoff = 2000 * 2 ** attempt;
      log.warn("fetch failed, retrying", { url, attempt: attempt + 1, backoff, error: e.message });
      await sleep(backoff);
    }
  }
}
