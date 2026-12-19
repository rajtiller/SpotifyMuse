"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fmtDate } from "@/lib/format";

/** "Data as of …" badge; fetched client-side so static pages never show a stale date. */
export function Freshness() {
  const [date, setDate] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    fetch("/api/status")
      .then((r) => r.json())
      .then((s) => setDate(s.dataDate ?? null))
      .catch(() => setDate(null));
  }, []);
  if (date === undefined) return null;
  return (
    <Link href="/status" className="hidden items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground sm:flex" title="Data freshness">
      <span className={`size-1.5 rounded-full ${date ? "bg-positive" : "bg-negative"}`} />
      {date ? `Data as of ${fmtDate(date)}` : "No data yet"}
    </Link>
  );
}
