import type { Metadata } from "next";
import { getStatus } from "@/lib/status";
import { countryName } from "@/lib/countries";
import { fmtDate, fmtInt } from "@/lib/format";
import { StatCard } from "@/components/stat-card";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "Data status" };
export const dynamic = "force-dynamic";

export default async function StatusPage() {
  const s = await getStatus();
  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Data status</h1>
        <p className="mt-1 text-muted-foreground">
          SpotifyMuse re-scrapes kworb.net once a day and keeps every day as a snapshot, so trends get richer over time.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Data as of" value={s.dataDate ? fmtDate(s.dataDate) : "—"} sub={s.lastUpdated ? `Scraped ${new Date(s.lastUpdated).toUTCString().replace(" GMT", " UTC")}` : "Never scraped"} />
        <StatCard label="Songs" value={fmtInt(s.counts.tracks)} />
        <StatCard label="Artists" value={fmtInt(s.counts.artists)} />
        <StatCard label="Daily snapshots" value={fmtInt(s.counts.snapshots)} sub={`${fmtInt(s.counts.chartEntries)} chart rows`} />
      </div>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Markets</h2>
        <div className="flex flex-wrap gap-2">
          {s.markets.length ? (
            s.markets.map((m) => (
              <span key={m} className="rounded-full border bg-card px-3 py-1 text-sm">
                {countryName(m)}
              </span>
            ))
          ) : (
            <span className="text-sm text-muted-foreground">None yet — run npm run scrape.</span>
          )}
        </div>
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Sources</h2>
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-3 py-2.5 font-medium">Source</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium">Data date</th>
                <th className="px-3 py-2.5 text-right font-medium">Rows</th>
                <th className="px-3 py-2.5 font-medium">Finished</th>
              </tr>
            </thead>
            <tbody>
              {s.sources.map((r) => (
                <tr key={r.source} className="border-b last:border-0">
                  <td className="px-3 py-2 font-mono text-xs">{r.source}</td>
                  <td className="px-3 py-2">
                    <span className={r.status === "ok" ? "text-positive" : r.status === "error" ? "text-negative" : "text-muted-foreground"} title={r.error ?? undefined}>
                      {r.status}
                    </span>
                  </td>
                  <td className="px-3 py-2">{fmtDate(r.dataDate)}</td>
                  <td className="px-3 py-2 text-right tabular">{fmtInt(r.rows)}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{r.finishedAt ? new Date(r.finishedAt).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>
    </div>
  );
}
