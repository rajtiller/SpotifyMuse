import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, MessageSquare } from "lucide-react";
import { getTrack } from "@/lib/entities";
import { countryName } from "@/lib/countries";
import { fmtCompact, fmtDate, fmtInt, ordinal } from "@/lib/format";
import { StatCard } from "@/components/stat-card";
import { DataTable } from "@/components/data-table";
import { AnswerChart } from "@/components/answer-chart";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await getTrack(id);
  return { title: d ? `${d.track.title} — ${d.track.artistName}` : "Song" };
}

export default async function TrackPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await getTrack(id);
  if (!d) notFound();
  const { track, stat } = d;
  const globalTotals = d.totals.find((t) => t.country === "global" && t.chartType === "daily");
  const globalNow = d.charts.find((c) => c.country === "global" && c.chartType === "daily");

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Song</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight sm:text-4xl">{track.title}</h1>
          <p className="mt-1 text-muted-foreground">
            {track.artists.length
              ? track.artists.map((a, i) => (
                  <span key={a.artistId}>
                    {i > 0 && ", "}
                    <Link href={`/artist/${a.artistId}`} className="hover:text-primary hover:underline">
                      {a.artist.name}
                    </Link>
                  </span>
                ))
              : track.artistName}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href={`/?q=${encodeURIComponent(`Show the stream history of ${track.title} by ${track.artists[0]?.artist.name ?? track.artistName}`)}`}>
              <MessageSquare /> Ask about this song
            </Link>
          </Button>
          {!track.id.startsWith("x") && (
            <Button variant="ghost" size="sm" asChild>
              <a href={`https://kworb.net/spotify/track/${track.id}.html`} target="_blank" rel="noreferrer">
                kworb <ExternalLink />
              </a>
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="All-time streams" value={stat ? fmtCompact(stat.totalStreams) : "—"} sub={stat ? fmtInt(stat.totalStreams) : "Not in kworb's all-time list"} />
        <StatCard label="Daily streams" value={stat?.dailyStreams ? fmtCompact(stat.dailyStreams) : globalNow?.streams ? fmtCompact(globalNow.streams) : "—"} sub={d.tDate ? fmtDate(d.tDate) : undefined} />
        <StatCard label="All-time rank" value={d.rank ? ordinal(d.rank) : "—"} sub="Most-streamed songs list" />
        <StatCard
          label="Global daily chart"
          value={globalNow ? `#${globalNow.position}` : "—"}
          sub={globalTotals ? `${fmtInt(globalTotals.chartRuns)} days · peak #${globalTotals.peak}` : globalNow ? `${fmtInt(globalNow.chartRuns)} days on chart` : "Not charting"}
        />
      </div>

      {(d.history.length > 1 || d.globalPositions.length > 1) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {d.history.length > 1 && (
            <Card className="p-5">
              <AnswerChart spec={{ type: "line", title: "Daily streams", xKey: "date", series: [{ key: "value", label: "Daily streams" }], data: d.history.map((h) => ({ date: h.date, value: h.dailyStreams })), format: "compact" }} />
            </Card>
          )}
          {d.globalPositions.length > 1 && (
            <Card className="p-5">
              <AnswerChart spec={{ type: "line", title: "Global daily chart position", xKey: "date", series: [{ key: "value", label: "Position" }], data: d.globalPositions.map((p) => ({ date: p.chartDate, value: p.position })), format: "rank" }} />
            </Card>
          )}
        </div>
      )}

      {d.charts.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Current chart positions</h2>
          <DataTable
            columns={[
              { key: "market", label: "Chart", format: "text" },
              { key: "rank", label: "Pos", format: "rank" },
              { key: "change", label: "+/-", format: "change" },
              { key: "streams", label: "Streams", format: "int" },
              { key: "runs", label: "Days/Wks", format: "int" },
              { key: "peak", label: "Peak", format: "rank" },
              { key: "date", label: "Chart date", format: "date" },
            ]}
            rows={d.charts.map((c) => ({ market: `${c.market} ${c.chartType}`, rank: c.position, change: c.positionChange, streams: c.streams, runs: c.chartRuns, peak: c.peak, date: c.chartDate }))}
          />
        </section>
      )}

      {d.totals.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Chart career</h2>
          <DataTable
            columns={[
              { key: "market", label: "Chart", format: "text" },
              { key: "runs", label: "Days/Wks", format: "int", hint: "Total days (daily chart) or weeks (weekly chart) on the chart." },
              { key: "top10", label: "Top 10", format: "int" },
              { key: "peak", label: "Peak", format: "text" },
              { key: "best", label: "Best period", format: "int", hint: "Most streams in a single day or week on the chart." },
              { key: "total", label: "Chart streams", format: "int" },
            ]}
            rows={d.totals.map((t) => ({
              market: `${countryName(t.country)} ${t.chartType}`,
              runs: t.chartRuns,
              top10: t.top10Runs,
              peak: t.peak ? `#${t.peak}${t.timesAtPeak && t.timesAtPeak > 1 ? ` (x${t.timesAtPeak})` : ""}` : null,
              best: t.peakStreams,
              total: t.totalStreams,
            }))}
          />
        </section>
      )}
      <p className="text-xs text-muted-foreground">Data from kworb.net{d.tDate ? ` as of ${fmtDate(d.tDate)}` : ""}.</p>
    </div>
  );
}
