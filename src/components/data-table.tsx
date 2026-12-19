"use client";
import Link from "next/link";
import { Info, MessageSquarePlus } from "lucide-react";
import { fmtCompact, fmtDate, fmtInt, fmtPct, fmtSigned } from "@/lib/format";
import { cn } from "@/lib/utils";
import { isEntity, type Cell, type Column } from "@/lib/query/types";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

function ChangeCell({ value }: { value: string | null }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const v = value.toUpperCase();
  if (v === "NEW") return <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary">NEW</span>;
  if (v === "RE") return <span className="rounded bg-chart-2/15 px-1.5 py-0.5 text-[10px] font-bold text-chart-2">RE</span>;
  const n = Number(v.replace("+", ""));
  if (!Number.isFinite(n) || n === 0) return <span className="text-muted-foreground">=</span>;
  return <span className={n > 0 ? "text-positive" : "text-negative"}>{n > 0 ? `▲${n}` : `▼${-n}`}</span>;
}

export function formatCell(c: Column, v: Cell): string {
  if (v === null || v === undefined) return "";
  if (isEntity(v)) return v.sub ? `${v.label} — ${v.sub}` : v.label;
  if (typeof v === "string") return c.format === "date" ? v : v;
  switch (c.format) {
    case "compact":
      return fmtCompact(v);
    case "signed":
      return fmtSigned(v);
    case "pct":
      return fmtPct(v);
    case "rank":
      return String(v);
    default:
      return fmtInt(v);
  }
}

export function DataTable({
  columns,
  rows,
  onAsk,
}: {
  columns: Column[];
  rows: Record<string, Cell>[];
  onAsk?: (q: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            {columns.map((c) => (
              <th
                key={c.key}
                className={cn("px-3 py-2.5 font-medium whitespace-nowrap", c.format !== "entity" && c.format !== "text" && c.format !== "date" && "text-right")}
              >
                {c.hint ? (
                  <Tooltip>
                    <TooltipTrigger className="inline-flex cursor-help items-center gap-1 uppercase">
                      {c.label}
                      <Info className="size-3 opacity-60" aria-hidden />
                    </TooltipTrigger>
                    <TooltipContent className="normal-case tracking-normal">{c.hint}</TooltipContent>
                  </Tooltip>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b last:border-0 transition-colors hover:bg-muted/40">
              {columns.map((c) => {
                const v = r[c.key];
                if (c.format === "entity" && isEntity(v)) {
                  const askQ = v.kind === "track" ? `How many streams does ${v.label} by ${v.sub?.split(/,| & /)[0] ?? ""} have?` : `How many monthly listeners does ${v.label} have?`;
                  return (
                    <td key={c.key} className="max-w-[16rem] px-3 py-2 sm:max-w-xs">
                      <div className="group flex items-center gap-2">
                        <div className="min-w-0">
                          <Link href={`/${v.kind}/${v.id}`} className="block truncate font-medium hover:text-primary hover:underline">
                            {v.label}
                          </Link>
                          {v.sub && <div className="truncate text-xs text-muted-foreground">{v.sub}</div>}
                        </div>
                        {onAsk && (
                          <button
                            type="button"
                            onClick={() => onAsk(askQ)}
                            title={`Ask: ${askQ}`}
                            data-export-ignore
                            className="ml-auto shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-primary group-hover:opacity-100 focus:opacity-100"
                          >
                            <MessageSquarePlus className="size-3.5" />
                            <span className="sr-only">Ask about {v.label}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  );
                }
                if (c.format === "change") {
                  return (
                    <td key={c.key} className="px-3 py-2 text-right text-xs font-medium tabular">
                      <ChangeCell value={typeof v === "string" ? v : null} />
                    </td>
                  );
                }
                const text = v == null ? "—" : c.format === "date" && typeof v === "string" ? fmtDate(v) : formatCell(c, v);
                const tone =
                  (c.format === "signed" || c.format === "pct") && typeof v === "number"
                    ? v > 0
                      ? "text-positive"
                      : v < 0
                        ? "text-negative"
                        : ""
                    : "";
                return (
                  <td
                    key={c.key}
                    className={cn(
                      "px-3 py-2 whitespace-nowrap tabular",
                      c.format !== "text" && c.format !== "date" && "text-right",
                      c.format === "rank" && "font-medium",
                      v == null && "text-muted-foreground",
                      tone,
                    )}
                  >
                    {c.format === "rank" && typeof v === "number" ? `#${v}` : text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
