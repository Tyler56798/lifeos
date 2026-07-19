"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

// Expanded-row trend chart, light theme per the Humanaut reference:
// dark navy line with dots on a white surface.
export function LightTrend({
  data,
  label,
  unit,
}: {
  data: { date: string; value: number; note?: string | null }[];
  label: string;
  unit?: string;
}) {
  if (data.length < 2) return null;
  return (
    <div className="h-44 w-full">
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
            tick={{ fill: "#9aa0a6", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={44}
            domain={["auto", "auto"]}
          />
          <Tooltip
            content={({ active, payload, label: xLabel }) => {
              if (!active || !payload?.length) return null;
              const p = payload[0];
              const note = (p?.payload as { note?: string | null })?.note;
              return (
                <div
                  style={{
                    background: "#ffffff",
                    border: "1px solid #e2e2e2",
                    borderRadius: 8,
                    boxShadow: "0 4px 16px rgba(0,0,0,0.08)",
                    fontSize: 12,
                    color: "#17181a",
                    padding: "8px 10px",
                    maxWidth: 260,
                  }}
                >
                  <p style={{ color: "#9aa0a6", marginBottom: 3 }}>{xLabel}</p>
                  <p>
                    {label}: <strong>{Number(p.value).toFixed(1)}</strong>
                    {unit ? ` ${unit}` : ""}
                  </p>
                  {note && (
                    <p style={{ marginTop: 3, fontStyle: "italic", color: "#b8763a" }}>
                      &ldquo;{note}&rdquo;
                    </p>
                  )}
                </div>
              );
            }}
          />
          <Line
            type="linear"
            dataKey="value"
            stroke="#2b3a55"
            strokeWidth={1.5}
            dot={{ r: 3.5, fill: "#2b3a55", strokeWidth: 0 }}
            activeDot={{ r: 5 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
