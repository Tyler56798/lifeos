"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

// Palette validated against the #0a0a0a surface (dataviz six-checks):
const SERIES = "#2a78d6"; // blue — data (light-surface step)
const TARGET = "#c98500"; // amber — goal/target reference
const GRID = "#ececec";
const INK_MUTED = "#9aa0a6";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

function compactUsd(v: number) {
  if (Math.abs(v) >= 1000) return `$${(v / 1000).toFixed(0)}k`;
  return `$${v.toFixed(0)}`;
}

const tooltipStyle = {
  backgroundColor: "#ffffff",
  border: "1px solid #e2e2e2",
  borderRadius: 8,
  fontSize: 12,
  color: "#17181a",
};

export type NetWorthPoint = { t: number; netWorth: number; live?: boolean }; // t = ms (noon ET)
type Range = "1Y" | "All";
const RANGE_DAYS: Record<Range, number | null> = { "1Y": 370, All: null };

// Month-end net-worth trend on a real time axis (2026-09-04). Points are the
// close of each month plus today's live value (hollow dot); the owner does
// not want daily points.
export function NetWorthChart({
  points,
  goalValue,
  goalDate,
  projection,
  defaultRange = "1Y",
}: {
  points: NetWorthPoint[];
  goalValue: number;
  goalDate: string;
  projection: { date: string; onTrack: boolean } | null;
  defaultRange?: Range;
}) {
  const [range, setRange] = useState<Range>(defaultRange);
  if (points.length < 2) {
    return (
      <p className="text-xs text-neutral-500">
        The trend chart appears after a few daily snapshots (one is taken every night) — or
        import historical data to fill it instantly.
      </p>
    );
  }
  const last = points[points.length - 1].t;
  const days = RANGE_DAYS[range];
  const visible = days == null ? points : points.filter((p) => p.t >= last - days * 86400000);
  const shown = visible.length >= 2 ? visible : points.slice(-2);
  const spanDays = (shown[shown.length - 1].t - shown[0].t) / 86400000;
  const fmtTick = (t: number) => {
    const d = new Date(t);
    if (spanDays > 150) {
      return `${d.toLocaleDateString("en-US", { month: "short" })} '${String(d.getFullYear()).slice(2)}`;
    }
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };
  const liveT = points.find((p) => p.live)?.t;
  const fmtLabel = (t: number) =>
    t === liveT
      ? "Today (live)"
      : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const yDomain: [string, (n: number) => number] = [
    "auto",
    (dataMax: number) => Math.max(dataMax, goalValue * 1.05),
  ];

  return (
    <div>
      <div className="mb-2 flex items-center justify-end gap-1">
        {(["1Y", "All"] as Range[]).map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setRange(r)}
            className="rounded-md px-2 py-0.5 text-[11px] font-medium"
            style={
              range === r
                ? { background: "#17181a", color: "#fff" }
                : { background: "#f1f2f3", color: "#6b7075" }
            }
          >
            {r}
          </button>
        ))}
      </div>
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={shown} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
            <CartesianGrid stroke={GRID} strokeDasharray="0" vertical={false} />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              tickFormatter={fmtTick}
              tick={{ fill: INK_MUTED, fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: GRID }}
              minTickGap={40}
            />
            <YAxis
              tick={{ fill: INK_MUTED, fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={compactUsd}
              width={48}
              domain={yDomain}
            />
            <Tooltip
              contentStyle={tooltipStyle}
              labelFormatter={(t) => fmtLabel(Number(t))}
              formatter={(value) => [usd.format(Number(value)), "Net worth"]}
            />
            <ReferenceLine
              y={goalValue}
              stroke={TARGET}
              strokeDasharray="6 4"
              label={{
                value: `Goal ${compactUsd(goalValue)}`,
                position: "insideTopRight",
                fill: TARGET,
                fontSize: 11,
              }}
            />
            <Line
              type="monotone"
              dataKey="netWorth"
              stroke={SERIES}
              strokeWidth={2}
              dot={(props: { cx?: number; cy?: number; payload?: NetWorthPoint; key?: React.Key | null }) => (
                <circle
                  key={props.key ?? undefined}
                  cx={props.cx}
                  cy={props.cy}
                  r={props.payload?.live ? 4 : 3}
                  fill={props.payload?.live ? "#ffffff" : SERIES}
                  stroke={SERIES}
                  strokeWidth={props.payload?.live ? 2 : 0}
                />
              )}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs text-neutral-400">
        {projection ? (
          <>
            At the current pace you reach {usd.format(goalValue)} around{" "}
            <span className="text-neutral-200">{projection.date}</span> — deadline{" "}
            {goalDate} ·{" "}
            <span className={projection.onTrack ? "text-emerald-400" : "text-amber-400"}>
              {projection.onTrack ? "ahead of goal" : "behind goal"}
            </span>
          </>
        ) : (
          <>Not enough trend yet to project — more snapshots (or historical import) will fix that.</>
        )}
      </p>
    </div>
  );
}

export function SimpleLine({
  data,
  valueLabel,
  unit,
  color = SERIES,
}: {
  data: { date: string; value: number }[];
  valueLabel: string;
  unit?: string;
  color?: string;
}) {
  if (data.length < 2) {
    return <p className="text-xs text-neutral-500">Needs a few days of data to draw.</p>;
  }
  return (
    <div className="h-40 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fill: INK_MUTED, fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            minTickGap={40}
          />
          <YAxis
            tick={{ fill: INK_MUTED, fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={40}
            domain={["auto", "auto"]}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(value) => [`${Number(value)}${unit ? ` ${unit}` : ""}`, valueLabel]}
          />
          <Line
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// Custom tooltip that also surfaces DEXA notes attached to a data point.
const SERIES_LABELS: Record<string, string> = {
  estimate: "Estimate",
  verified: "DEXA (verified)",
  leanEst: "Lean (est.)",
  fatEst: "Fat (est.)",
  leanVerified: "Lean (DEXA)",
  fatVerified: "Fat (DEXA)",
};

function NoteTooltip({
  active,
  payload,
  label,
  unit,
  seriesLabel,
}: {
  active?: boolean;
  payload?: { dataKey?: string | number; value?: number | string; payload?: { note?: string | null } }[];
  label?: string;
  unit?: string;
  seriesLabel?: string;
}) {
  if (!active || !payload?.length) return null;
  const entries = payload.filter((p) => p.value != null);
  if (!entries.length) return null;
  const note = entries[0]?.payload?.note;
  return (
    <div
      style={{
        backgroundColor: "#ffffff",
        border: "1px solid #e2e2e2",
        borderRadius: 8,
        fontSize: 12,
        color: "#17181a",
        padding: "8px 10px",
        maxWidth: 260,
      }}
    >
      <p style={{ color: "#9aa0a6", marginBottom: 4 }}>{label}</p>
      {entries.map((p, i) => (
        <p key={i}>
          {SERIES_LABELS[String(p.dataKey)] ?? seriesLabel ?? p.dataKey}:{" "}
          {Number(p.value).toFixed(1)}
          {unit ?? ""}
        </p>
      ))}
      {note && (
        <p style={{ marginTop: 4, fontStyle: "italic", color: "#b8763a" }}>&ldquo;{note}&rdquo;</p>
      )}
    </div>
  );
}

// Lab-marker trend: one marker across panels, panel notes in the tooltip.
export function MarkerLine({
  data,
  label,
  unit,
}: {
  data: { date: string; value: number; note?: string | null }[];
  label: string;
  unit?: string;
}) {
  return (
    <div className="h-36 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fill: INK_MUTED, fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            minTickGap={40}
          />
          <YAxis
            tick={{ fill: INK_MUTED, fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={44}
            domain={["auto", "auto"]}
          />
          <Tooltip content={<NoteTooltip unit={unit ? ` ${unit}` : ""} seriesLabel={label} />} />
          <Line
            type="monotone"
            dataKey="value"
            stroke={SERIES}
            strokeWidth={2}
            dot={{ r: 4, fill: SERIES, strokeWidth: 0 }}
            activeDot={{ r: 5 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// Body fat: amber line+dots = verified DEXA measurements (connected); dashed
// blue line = estimate interpolated from weight change (lean mass assumed
// constant since the last scan). Hover shows any note on the scan.
export function BodyFatChart({
  points,
}: {
  points: { date: string; estimate: number | null; verified: number | null; note?: string | null }[];
}) {
  if (!points.length) {
    return (
      <p className="text-xs text-neutral-500">
        Upload a DEXA scan to anchor this chart — weight logs then estimate body fat between scans.
      </p>
    );
  }
  return (
    <div className="h-44 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fill: INK_MUTED, fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            minTickGap={40}
          />
          <YAxis
            tick={{ fill: INK_MUTED, fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={40}
            domain={["auto", "auto"]}
            tickFormatter={(v: number) => `${v}%`}
          />
          <Tooltip content={<NoteTooltip unit="%" />} />
          <Line
            type="monotone"
            dataKey="estimate"
            stroke={SERIES}
            strokeWidth={2}
            strokeDasharray="5 4"
            dot={false}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="verified"
            stroke={TARGET}
            strokeWidth={2}
            dot={{ r: 5, fill: TARGET, strokeWidth: 0 }}
            activeDot={{ r: 6 }}
            connectNulls
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// Body composition: lean mass + fat mass in lb. Dashed = estimated from
// weight (lean assumed constant since last DEXA); dots = verified DEXA values.
const LEAN = SERIES; // blue
const FAT = "#008300"; // green (light-surface step)

export function BodyCompChart({
  points,
}: {
  points: {
    date: string;
    leanEst: number | null;
    fatEst: number | null;
    leanVerified: number | null;
    fatVerified: number | null;
    note?: string | null;
  }[];
}) {
  if (!points.length) {
    return (
      <p className="text-xs text-neutral-500">
        Upload a DEXA scan — lean and fat mass then track between scans via weigh-ins.
      </p>
    );
  }
  return (
    <div>
      <div className="mb-2 flex gap-4 text-xs text-neutral-400">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: LEAN }} />
          Lean mass
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: FAT }} />
          Fat mass
        </span>
        <span className="text-neutral-600">dashed = estimate · dot = DEXA verified</span>
      </div>
      <div className="h-44 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis
              dataKey="date"
              tick={{ fill: INK_MUTED, fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: GRID }}
              minTickGap={40}
            />
            <YAxis
              tick={{ fill: INK_MUTED, fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={40}
              domain={["auto", "auto"]}
              tickFormatter={(v: number) => `${v}`}
            />
            <Tooltip content={<NoteTooltip unit=" lb" />} />
            <Line type="monotone" dataKey="leanEst" stroke={LEAN} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls />
            <Line type="monotone" dataKey="fatEst" stroke={FAT} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls />
            <Line type="monotone" dataKey="leanVerified" stroke={LEAN} strokeWidth={2} dot={{ r: 5, fill: LEAN, strokeWidth: 0 }} activeDot={{ r: 6 }} connectNulls />
            <Line type="monotone" dataKey="fatVerified" stroke={FAT} strokeWidth={2} dot={{ r: 5, fill: FAT, strokeWidth: 0 }} activeDot={{ r: 6 }} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function MonthlyBars({
  data,
  target,
  valueLabel,
}: {
  data: { month: string; value: number }[];
  target: number | null;
  valueLabel: string;
}) {
  if (!data.length) {
    return <p className="text-xs text-neutral-500">No data yet.</p>;
  }
  return (
    <div className="h-44 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="month"
            tick={{ fill: INK_MUTED, fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: GRID }}
          />
          <YAxis
            tick={{ fill: INK_MUTED, fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            tickFormatter={compactUsd}
            width={48}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            cursor={{ fill: "#00000008" }}
            formatter={(value) => [usd.format(Number(value)), valueLabel]}
          />
          {target != null && (
            <ReferenceLine
              y={target}
              stroke={TARGET}
              strokeDasharray="6 4"
              label={{
                value: compactUsd(target),
                position: "insideTopRight",
                fill: TARGET,
                fontSize: 11,
              }}
            />
          )}
          <ReferenceLine y={0} stroke={GRID} />
          <Bar dataKey="value" fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={40} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
