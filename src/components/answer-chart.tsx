"use client";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtCompact, fmtDate, fmtInt } from "@/lib/format";
import type { ChartSpec } from "@/lib/query/types";

const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)"];

function fmt(format: ChartSpec["format"], v: number) {
  if (format === "rank") return `#${v}`;
  return format === "compact" ? fmtCompact(v) : fmtInt(v);
}

const tooltipStyle = {
  background: "var(--card)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontSize: 12,
  color: "var(--foreground)",
};

export function AnswerChart({ spec }: { spec: ChartSpec }) {
  if (spec.type === "bar") {
    const height = Math.max(160, spec.data.length * 30 + 30);
    const negative = spec.data.some((d) => typeof d.value === "number" && d.value < 0);
    return (
      <figure>
        <figcaption className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{spec.title}</figcaption>
        <ResponsiveContainer width="100%" height={height}>
          <BarChart data={spec.data} layout="vertical" margin={{ left: 8, right: 24, top: 4, bottom: 4 }}>
            <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis
              type="number"
              tickFormatter={(v) => fmt(spec.format === "rank" ? "int" : spec.format, v)}
              tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              type="category"
              dataKey={spec.xKey}
              width={150}
              tick={{ fontSize: 12, fill: "var(--foreground)" }}
              tickFormatter={(s: string) => (s.length > 22 ? `${s.slice(0, 21)}…` : s)}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.5 }}
              contentStyle={tooltipStyle}
              formatter={(v) => [fmtInt(Number(v)), spec.series[0]?.label ?? ""]}
            />
            <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={22}>
              {spec.data.map((d, i) => (
                <Cell
                  key={i}
                  fill={negative && typeof d.value === "number" && d.value < 0 ? "var(--negative)" : i === 0 ? "var(--chart-1)" : "color-mix(in oklch, var(--chart-1) 55%, transparent)"}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </figure>
    );
  }
  return (
    <figure>
      <figcaption className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{spec.title}</figcaption>
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={spec.data} margin={{ left: 8, right: 16, top: 8, bottom: 4 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey={spec.xKey}
            tickFormatter={(d: string) => fmtDate(d).replace(/, \d{4}$/, "")}
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            axisLine={false}
            tickLine={false}
            minTickGap={24}
          />
          <YAxis
            reversed={spec.format === "rank"}
            domain={spec.format === "rank" ? [1, "auto"] : ["auto", "auto"]}
            allowDecimals={false}
            tickFormatter={(v) => fmt(spec.format, v)}
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            axisLine={false}
            tickLine={false}
            width={64}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            labelFormatter={(d) => fmtDate(String(d))}
            formatter={(v, name) => [spec.format === "rank" ? `#${v}` : fmtInt(Number(v)), name]}
          />
          {spec.series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
          {spec.series.map((s, i) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={COLORS[i % COLORS.length]}
              strokeWidth={2.25}
              dot={spec.data.length < 40}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </figure>
  );
}
