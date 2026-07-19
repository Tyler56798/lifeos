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
