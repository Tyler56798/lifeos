"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export type CorrelationPoint = {
  date: string; // display label
  readiness: number | null;
  sleep: number | null;
  drankPrevNight: boolean;
};

// Readiness + sleep trend with markers on mornings after alcohol.
export function CorrelationChart({ data }: { data: CorrelationPoint[] }) {
  if (data.length < 2) return null;
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 4 }}>
          <CartesianGrid stroke="#efefef" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fill: "#9aa0a6", fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: "#e9e9e9" }}
            minTickGap={40}
          />
          <YAxis
            domain={[40, 100]}
            tick={{ fill: "#9aa0a6", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={30}
          />
          <Tooltip
            contentStyle={{ borderRadius: 10, border: "1px solid #e9e9e9", fontSize: 12 }}
            formatter={(v, name) => [String(v ?? ""), name]}
            labelFormatter={(l, payload) => {
              const p = payload?.[0]?.payload as CorrelationPoint | undefined;
              return `${l}${p?.drankPrevNight ? " · after drinking" : ""}`;
            }}
          />
          <Line type="monotone" dataKey="readiness" name="Readiness" stroke="#2d7f9d" strokeWidth={2} dot={false} connectNulls />
          <Line type="monotone" dataKey="sleep" name="Sleep score" stroke="#9aa0a6" strokeWidth={1.5} strokeDasharray="5 4" dot={false} connectNulls />
          {data.map((p, i) =>
            p.drankPrevNight && p.readiness != null ? (
              <ReferenceDot key={i} x={p.date} y={p.readiness} r={4} fill="#d64848" stroke="#fff" />
            ) : null
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
