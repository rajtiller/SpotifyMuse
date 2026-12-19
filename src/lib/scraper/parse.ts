import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";

/** Parse "1,234,567" / "+12,345" / "-5,678" / "−3" into a number; null for "", "-", "—", "NEW". */
export function parseNum(raw: string | undefined | null): number | null {
  if (raw == null) return null;
  const s = raw.replace(/[\s,\u00a0]/g, "").replace(/[−–]/g, "-");
  if (!s || s === "-" || s === "—" || s === "=" || /^[a-z]+$/i.test(s)) return null;
  const m = s.match(/^([+-]?)(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const n = Number(m[2]);
  return m[1] === "-" ? -n : n;
}

/** Parse a peak cell like "(x12)" → 12. */
export function parseTimes(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const m = raw.match(/x\s*(\d+)/i);
  return m ? Number(m[1]) : parseNum(raw);
}

/** Normalise a table header for lookup: "Streams+" → "streamsplus", "Daily +/-" → "dailyplusminus". */
export function headerKey(h: string): string {
  return h
    .toLowerCase()
    .replace(/\+/g, "plus")
    .replace(/[-−]/g, "minus")
    .replace(/[^a-z0-9]/g, "");
}

export interface LinkedEntity {
  id: string;
  name: string;
}

export interface CreditCell {
  text: string;
  track: LinkedEntity | null;
  artists: LinkedEntity[];
  artistName: string;
  title: string;
}

/** Extract an ID from hrefs like "../track/0VjIjW4GlUZAMYd2vXMi3b.html" or "artist/1Xyo..._songs.html". */
export function idFromHref(href: string | undefined, kind: "track" | "artist"): string | null {
  if (!href) return null;
  const m = href.match(new RegExp(`${kind}/([A-Za-z0-9]{10,32})`));
  return m ? m[1] : null;
}

/**
 * Parse kworb's "Artist and Title" cell. Typical shapes:
 *   <a href="../artist/ID.html">The Weeknd</a> - <a href="../track/ID.html">Blinding Lights</a>
 *   <a artist>Lady Gaga</a> - <a track>Die With A Smile</a> (w/ <a artist>Bruno Mars</a>)
 */
export function parseCreditCell($: cheerio.CheerioAPI, cell: cheerio.Cheerio<AnyNode>): CreditCell {
  const text = cell.text().replace(/\s+/g, " ").trim();
  let track: LinkedEntity | null = null;
  const artists: LinkedEntity[] = [];
  cell.find("a").each((_, a) => {
    const el = $(a as Element);
    const href = el.attr("href");
    const name = el.text().trim();
    const tid = idFromHref(href, "track");
    const aid = idFromHref(href, "artist");
    if (tid && !track) track = { id: tid, name };
    else if (aid && !artists.some((x) => x.id === aid)) artists.push({ id: aid, name });
  });

  // Split "Artist - Title" on the first " - " that follows the lead credit.
  let artistName = artists[0]?.name ?? "";
  let title = (track as LinkedEntity | null)?.name ?? "";
  const dash = text.indexOf(" - ");
  if (dash > 0) {
    if (!artistName) artistName = text.slice(0, dash).trim();
    if (!title) title = text.slice(dash + 3).trim();
    // Keep the full credit (e.g. "Kendrick Lamar & SZA") as kworb displays it.
    const leadPart = text.slice(0, dash).trim();
    if (leadPart.length >= artistName.length) artistName = leadPart;
  }
  if (!title) title = text;
  return { text, track, artists, artistName, title };
}

export interface ParsedTable {
  headers: string[];
  keys: string[];
  rows: cheerio.Cheerio<Element>[];
  $: cheerio.CheerioAPI;
  /** Return the cell for the first header key that matches any candidate. */
  cell(row: cheerio.Cheerio<Element>, ...candidates: string[]): cheerio.Cheerio<AnyNode> | null;
  text(row: cheerio.Cheerio<Element>, ...candidates: string[]): string | null;
  has(...candidates: string[]): boolean;
}

/** Pick the data table on a kworb page: the table with the most rows that has a header row. */
export function parseMainTable(html: string): ParsedTable {
  const $ = cheerio.load(html);
  let best: cheerio.Cheerio<Element> | null = null;
  let bestRows = -1;
  $("table").each((_, t) => {
    const tbl = $(t);
    const n = tbl.find("tr").length;
    if (tbl.find("th").length > 0 && n > bestRows) {
      best = tbl;
      bestRows = n;
    }
  });
  if (!best) throw new Error("No data table found on page");
  const table = best as cheerio.Cheerio<Element>;
  const headerCells = table.find("thead tr").first().find("th, td");
  const headers = (headerCells.length ? headerCells : table.find("tr").first().find("th"))
    .map((_, th) => $(th).text().replace(/\s+/g, " ").trim())
    .get();
  const keys = headers.map(headerKey);
  const rows: cheerio.Cheerio<Element>[] = [];
  table.find("tr").each((_, tr) => {
    const row = $(tr);
    if (row.find("th").length && !row.find("td").length) return; // header row
    if (row.find("td").length < 2) return;
    rows.push(row);
  });

  const indexOf = (...candidates: string[]) => {
    for (const c of candidates) {
      const i = keys.indexOf(c);
      if (i >= 0) return i;
    }
    return -1;
  };
  return {
    headers,
    keys,
    rows,
    $,
    has: (...c) => indexOf(...c) >= 0,
    cell(row, ...candidates) {
      const i = indexOf(...candidates);
      if (i < 0) return null;
      const td = row.find("td").eq(i);
      return td.length ? td : null;
    },
    text(row, ...candidates) {
      const c = this.cell(row, ...candidates);
      return c ? c.text().replace(/\s+/g, " ").trim() : null;
    },
  };
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * Find the date a kworb page's data refers to. Chart pages carry it in the
 * title ("... - 2026/12/18"); list pages say "Last updated: 2026/12/18".
 */
export function extractPageDate(html: string): string | null {
  const $ = cheerio.load(html);
  const haystacks = [
    $("title").text(),
    $("span.pagetitle, .pagetitle").text(),
    $("h1, h2, h3").first().text(),
    $(".subcontainer").text().slice(0, 4000),
  ];
  for (const h of haystacks) {
    // Totals pages: "Covers charts from 2014/08/10 to 2026/12/17." → the end date.
    const range = h.match(/from\s+\d{4}\/\d{1,2}\/\d{1,2}\s+to\s+(\d{4})\/(\d{1,2})\/(\d{1,2})/i);
    if (range) return iso(+range[1], +range[2], +range[3]);
    const updated = h.match(/(?:last\s+updated|updated)\s*:?\s*(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})/i);
    if (updated) return iso(+updated[1], +updated[2], +updated[3]);
    const m = h.match(/(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})/);
    if (m) return iso(+m[1], +m[2], +m[3]);
    const w = h.match(/(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})/i);
    if (w) return iso(+w[3], MONTHS[w[2].toLowerCase()], +w[1]);
  }
  return null;
}

function iso(y: number, m: number, d: number) {
  if (!y || !m || !d || m > 12 || d > 31) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Today (UTC) minus `days`, as YYYY-MM-DD. */
export function utcDate(daysAgo = 0): string {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return d.toISOString().slice(0, 10);
}
