"use client";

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
const SERIES = "#3987e5"; // blue — data
const TARGET = "#c98500"; // amber — goal/target reference
const GRID = "#262626";
const INK_MUTED = "#737373";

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
  backgroundColor: "#171717",
  border: "1px solid #404040",
  borderRadius: 8,
  fontSize: 12,
  color: "#ededed",
};

export function NetWorthChart({
  points,
  goalValue,
  goalDate,
  projection,
}: {
  points: { date: string; netWorth: number }[];
  goalValue: number;
  goalDate: string;
  projection: { date: string; onTrack: boolean } | null;
}) {
  if (points.length < 2) {
    return (
      <p className="text-xs text-neutral-500">
        The trend chart appears after a few daily snapshots (one is taken every night) — or
        import historical data to fill it instantly.
      </p>
    );
  }
  return (
    <div>
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
            <CartesianGrid stroke={GRID} strokeDasharray="0" vertical={false} />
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
              tickFormatter={compactUsd}
              width={48}
              domain={["auto", (dataMax: number) => Math.max(dataMax, goalValue * 1.05)]}
            />
            <Tooltip
              contentStyle={tooltipStyle}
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
              dot={false}
              activeDot={{ r: 4 }}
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

// Body fat: solid dots = verified DEXA measurements; dashed line = estimate
// interpolated from weight change (lean mass assumed constant since the last
// scan). Distinguishing verified from estimated is the point of this chart.
export function BodyFatChart({
  points,
}: {
  points: { date: string; estimate: number | null; verified: number | null }[];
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
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(value, name) => [
              `${Number(value).toFixed(1)}%`,
              name === "verified" ? "DEXA (verified)" : "Estimate",
            ]}
          />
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
            strokeWidth={0}
            dot={{ r: 5, fill: TARGET, strokeWidth: 0 }}
            connectNulls={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// Body composition: lean mass + fat mass in lb. Dashed = estimated from
// weight (lean assumed constant since last DEXA); dots = verified DEXA values.
const LEAN = SERIES; // blue
const FAT = "#199e70"; // green (validated with blue on the dark surface)

export function BodyCompChart({
  points,
}: {
  points: {
    date: string;
    leanEst: number | null;
    fatEst: number | null;
    leanVerified: number | null;
    fatVerified: number | null;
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
            <Tooltip
              contentStyle={tooltipStyle}
              formatter={(value, name) => {
                const label =
                  name === "leanEst"
                    ? "Lean (est.)"
                    : name === "fatEst"
                      ? "Fat (est.)"
                      : name === "leanVerified"
                        ? "Lean (DEXA)"
                        : "Fat (DEXA)";
                return [`${Number(value).toFixed(1)} lb`, label];
              }}
            />
            <Line type="monotone" dataKey="leanEst" stroke={LEAN} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls />
            <Line type="monotone" dataKey="fatEst" stroke={FAT} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls />
            <Line type="monotone" dataKey="leanVerified" stroke={LEAN} strokeWidth={0} dot={{ r: 5, fill: LEAN, strokeWidth: 0 }} connectNulls={false} />
            <Line type="monotone" dataKey="fatVerified" stroke={FAT} strokeWidth={0} dot={{ r: 5, fill: FAT, strokeWidth: 0 }} connectNulls={false} />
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
            cursor={{ fill: "#ffffff10" }}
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
