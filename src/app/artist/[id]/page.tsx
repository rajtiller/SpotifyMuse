import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, MessageSquare } from "lucide-react";
import { getArtist } from "@/lib/entities";
import { fmtCompact, fmtDate, fmtInt, fmtSigned, ordinal } from "@/lib/format";
import { StatCard } from "@/components/stat-card";
import { DataTable } from "@/components/data-table";
import { AnswerChart } from "@/components/answer-chart";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await getArtist(id);
  return { title: d ? `${d.artist.name} on Spotify` : "Artist" };
}

export default async function ArtistPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await getArtist(id);
  if (!d) notFound();
  const { artist, stat, listeners } = d;

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Artist</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight sm:text-4xl">{artist.name}</h1>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href={`/?q=${encodeURIComponent(`Compare ${artist.name} and Drake`)}`}>
              <MessageSquare /> Ask about {artist.name}
            </Link>
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <a href={`https://kworb.net/spotify/artist/${artist.id}_songs.html`} target="_blank" rel="noreferrer">
              kworb <ExternalLink />
            </a>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total streams" value={stat ? fmtCompact(stat.totalStreams) : "—"} sub={stat ? fmtInt(stat.totalStreams) : "Not in kworb's artist list"} hint="All streams of songs the artist is credited on." />
        <StatCard label="Daily streams" value={stat?.dailyStreams ? fmtCompact(stat.dailyStreams) : "—"} sub={d.dates.aDate ? fmtDate(d.dates.aDate) : undefined} />
        <StatCard
          label="Monthly listeners"
          value={listeners ? fmtCompact(listeners.listeners) : "—"}
          sub={listeners ? `${listeners.rank ? `${ordinal(listeners.rank)} · ` : ""}${fmtSigned(listeners.dailyChange)} today` : undefined}
        />
        <StatCard
          label="Peak listeners"
          value={listeners?.peakListeners ? fmtCompact(listeners.peakListeners) : "—"}
          sub={listeners?.peakRank ? `Peak rank #${listeners.peakRank}` : undefined}
        />
      </div>

      {(d.listenerHistory.length > 1 || d.streamHistory.length > 1) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {d.listenerHistory.length > 1 && (
            <Card className="p-5">
              <AnswerChart spec={{ type: "line", title: "Monthly listeners", xKey: "date", series: [{ key: "value", label: "Monthly listeners" }], data: d.listenerHistory.map((h) => ({ date: h.date, value: h.listeners })), format: "compact" }} />
            </Card>
          )}
          {d.streamHistory.length > 1 && (
            <Card className="p-5">
              <AnswerChart spec={{ type: "line", title: "Daily streams", xKey: "date", series: [{ key: "value", label: "Daily streams" }], data: d.streamHistory.map((h) => ({ date: h.date, value: h.dailyStreams })), format: "compact" }} />
            </Card>
          )}
        </div>
      )}

      {d.charts.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">On the charts now</h2>
          <DataTable
            columns={[
              { key: "market", label: "Chart", format: "text" },
              { key: "rank", label: "Pos", format: "rank" },
              { key: "change", label: "+/-", format: "change" },
              { key: "track", label: "Song", format: "entity" },
              { key: "streams", label: "Streams", format: "int" },
            ]}
            rows={d.charts.slice(0, 40).map((c) => ({
              market: `${c.market} ${c.chartType}`,
              rank: c.position,
              change: c.positionChange,
              track: { kind: "track", id: c.trackId, label: c.title, sub: c.artistName },
              streams: c.streams,
            }))}
          />
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Most streamed songs</h2>
        {d.songs.length ? (
          <DataTable
            columns={[
              { key: "rank", label: "#", format: "rank" },
              { key: "track", label: "Song", format: "entity" },
              { key: "total", label: "All-time streams", format: "int" },
              { key: "daily", label: "Daily", format: "int" },
            ]}
            rows={d.songs.map((s, i) => ({
              rank: i + 1,
              track: { kind: "track", id: s.trackId, label: s.track.title, sub: s.track.artistName },
              total: s.totalStreams,
              daily: s.dailyStreams,
            }))}
          />
        ) : (
          <p className="text-sm text-muted-foreground">None of {artist.name}&apos;s songs are in kworb&apos;s all-time most-streamed list.</p>
        )}
      </section>
      <p className="text-xs text-muted-foreground">Data from kworb.net{d.dates.tDate ? ` as of ${fmtDate(d.dates.tDate)}` : ""}.</p>
    </div>
  );
}
