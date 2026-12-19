"use client";
import { useRef, useState } from "react";
import { toPng } from "html-to-image";
import { AlertCircle, Check, Download, ImageDown, Info, Link2, Sparkles } from "lucide-react";
import { fmtDate } from "@/lib/format";
import type { Answer } from "@/lib/query/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RichText } from "@/components/rich-text";
import { DataTable, formatCell } from "@/components/data-table";
import { AnswerChart } from "@/components/answer-chart";

function toCsv(a: Answer): string {
  if (!a.table) return "";
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const header = a.table.columns.map((c) => esc(c.label)).join(",");
  const lines = a.table.rows.map((r) =>
    a.table!.columns
      .map((c) => {
        const v = r[c.key];
        // Raw numbers in CSV, not formatted strings.
        if (typeof v === "number" && c.format !== "pct") return String(v);
        return esc(formatCell(c, v ?? null));
      })
      .join(","),
  );
  return [header, ...lines, "", esc(`Source: kworb.net, data as of ${a.asOf ?? "unknown"}`)].join("\n");
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "spotifymuse";
}

function download(name: string, href: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

export function AnswerCard({ answer, onAsk }: { answer: Answer; onAsk: (q: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const failed = answer.status !== "ok";

  async function exportImage() {
    if (!ref.current) return;
    setExporting(true);
    try {
      const bg = getComputedStyle(document.body).backgroundColor;
      const png = await toPng(ref.current, {
        backgroundColor: bg,
        pixelRatio: 2,
        filter: (node) => !(node instanceof HTMLElement && node.dataset.exportIgnore !== undefined),
      });
      download(`${slug(answer.question)}.png`, png);
    } finally {
      setExporting(false);
    }
  }

  function exportCsv() {
    const blob = new Blob([toCsv(answer)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    download(`${slug(answer.question)}.csv`, url);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyLink() {
    const url = `${location.origin}/?q=${encodeURIComponent(answer.question)}`;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Card ref={ref} className="animate-fade-up overflow-hidden">
      <div className="space-y-5 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <div className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full ${failed ? "bg-muted text-muted-foreground" : "bg-primary/15 text-primary"}`}>
            {failed ? <AlertCircle className="size-4" /> : <Sparkles className="size-4" />}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-lg leading-relaxed text-foreground/90 sm:text-xl">
              <RichText text={answer.headline} />
            </p>
            {answer.details.map((d, i) => (
              <p key={i} className="text-sm leading-relaxed text-muted-foreground">
                <RichText text={d} />
              </p>
            ))}
          </div>
        </div>

        {answer.assumptions.length > 0 && (
          <div className="flex flex-col gap-1.5 rounded-md border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            {answer.assumptions.map((a, i) => (
              <div key={i} className="flex gap-2">
                <Info className="mt-0.5 size-3.5 shrink-0" />
                <span>{a}</span>
              </div>
            ))}
          </div>
        )}

        {answer.table && answer.table.rows.length > 0 && <DataTable columns={answer.table.columns} rows={answer.table.rows} onAsk={onAsk} />}

        {answer.chart && answer.chart.data.length > 1 && <AnswerChart spec={answer.chart} />}
        {answer.extraCharts?.map((c, i) => <AnswerChart key={i} spec={c} />)}

        {answer.footnotes.length > 0 && (
          <ol className="list-inside list-decimal space-y-1 text-xs text-muted-foreground">
            {answer.footnotes.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ol>
        )}

        <div className="flex flex-col gap-3 border-t pt-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {answer.sources.length > 0 ? (
              <>
                <span>
                  Data from{" "}
                  {answer.sources.map((s, i) => (
                    <span key={s.url}>
                      {i > 0 && ", "}
                      <a href={s.url} target="_blank" rel="noreferrer" className="underline decoration-dotted underline-offset-2 hover:text-primary" title={s.label}>
                        {s.url.replace("https://", "")}
                      </a>
                    </span>
                  ))}
                </span>
                {answer.asOf && <span>· as of {fmtDate(answer.asOf)}</span>}
              </>
            ) : (
              <span>SpotifyMuse · data from kworb.net</span>
            )}
            <Badge variant="muted" className="ml-0 sm:ml-1" title={answer.parser === "claude" ? "Question parsed by Claude" : "Question parsed by the built-in rule-based parser"}>
              {answer.parser === "claude" ? "Parsed by Claude" : "Rule parser"}
            </Badge>
          </div>
          <div className="flex items-center gap-1" data-export-ignore>
            <Button variant="ghost" size="sm" onClick={copyLink} title="Copy a link to this question">
              {copied ? <Check /> : <Link2 />}
              <span className="hidden sm:inline">{copied ? "Copied" : "Link"}</span>
            </Button>
            {answer.table && (
              <Button variant="ghost" size="sm" onClick={exportCsv} title="Download the table as CSV">
                <Download />
                <span className="hidden sm:inline">CSV</span>
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={exportImage} disabled={exporting} title="Download this answer as an image">
              <ImageDown />
              <span className="hidden sm:inline">{exporting ? "Saving…" : "Image"}</span>
            </Button>
          </div>
        </div>
      </div>

      {answer.suggestions.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t bg-muted/30 px-5 py-3 sm:px-6" data-export-ignore>
          <span className="py-1 text-xs font-medium text-muted-foreground">Follow up:</span>
          {answer.suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onAsk(s)}
              className="rounded-full border bg-card px-3 py-1 text-xs transition-colors hover:border-primary/50 hover:text-primary"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}
