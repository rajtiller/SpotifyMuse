// Types shared between the server (query engine) and the client (UI).
// Keep this file free of server-only imports.
import type { QueryPlan } from "./plan";

export interface EntityRef {
  kind: "track" | "artist";
  id: string;
  label: string;
  sub?: string;
}

export type Cell = string | number | null | EntityRef;

export type ColumnFormat = "text" | "int" | "compact" | "signed" | "rank" | "change" | "entity" | "date" | "pct";

export interface Column {
  key: string;
  label: string;
  format: ColumnFormat;
  /** "Explain this number": shown as a tooltip on the column header. */
  hint?: string;
}

export interface ChartSpec {
  type: "bar" | "line";
  title: string;
  xKey: string;
  series: { key: string; label: string }[];
  data: Record<string, string | number | null>[];
  format: "compact" | "int" | "rank";
}

export interface Source {
  label: string;
  url: string;
}

export type AnswerStatus = "ok" | "clarify" | "unsupported" | "no_data" | "not_found" | "error";

export interface Answer {
  question: string;
  status: AnswerStatus;
  /** One or two sentences; **double asterisks** mark emphasis. */
  headline: string;
  details: string[];
  assumptions: string[];
  table?: { columns: Column[]; rows: Record<string, Cell>[] };
  chart?: ChartSpec;
  /** Extra charts, e.g. a history line under a comparison bar chart. */
  extraCharts?: ChartSpec[];
  footnotes: string[];
  sources: Source[];
  /** The date the data refers to (YYYY-MM-DD). */
  asOf: string | null;
  suggestions: string[];
  plan: QueryPlan;
  parser: "claude" | "rules";
  cached?: boolean;
  tookMs?: number;
}

export function isEntity(c: Cell): c is EntityRef {
  return typeof c === "object" && c !== null && "kind" in c;
}
