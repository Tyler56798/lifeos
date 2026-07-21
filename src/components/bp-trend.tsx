"use client";

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const LEFT = "#2f6fb3"; // left arm — blue
const RIGHT = "#ee5f33"; // right arm — coral

export type BpPoint = {
  date: string;
  sysLeft?: number | null;
  diaLeft?: number | null;
  sysRight?: number | null;
  diaRight?: number | null;
};

// Both arms on one chart: solid = systolic, dashed = diastolic; blue = left, coral = right.
export function BpTrend({ data }: { data: BpPoint[] }) {
  if (data.length < 2) return null;
  return (
    <div className="h-52 w-full">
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
            domain={[50, 150]}
            tick={{ fill: "#9aa0a6", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={34}
          />
          <Tooltip
            contentStyle={{ borderRadius: 10, border: "1px solid #e9e9e9", fontSize: 12 }}
            formatter={(v, name) => [`${v ?? ""} mmHg`, name]}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Line type="monotone" dataKey="sysLeft" name="Sys L" stroke={LEFT} strokeWidth={2} dot={{ r: 3 }} connectNulls />
          <Line type="monotone" dataKey="diaLeft" name="Dia L" stroke={LEFT} strokeWidth={1.5} strokeDasharray="5 4" dot={{ r: 2.5 }} connectNulls />
          <Line type="monotone" dataKey="sysRight" name="Sys R" stroke={RIGHT} strokeWidth={2} dot={{ r: 3 }} connectNulls />
          <Line type="monotone" dataKey="diaRight" name="Dia R" stroke={RIGHT} strokeWidth={1.5} strokeDasharray="5 4" dot={{ r: 2.5 }} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
