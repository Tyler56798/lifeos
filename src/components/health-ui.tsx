"use client";

import { useState } from "react";
import { HU } from "@/lib/palette";

// Humanaut-style design tokens (light theme) — canonical values live in
// @/lib/palette so server components can import them too; re-exported here
// for existing client-side imports.
export { HU };

export type RowStatus = "optimal" | "normal" | "out";

export function statusColor(s: RowStatus | null | undefined) {
  return s === "optimal" ? HU.optimal : s === "out" ? HU.out : HU.normal;
}

export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <div style={{ width: 64, height: 24 }} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values
    .map(
      (v, i) =>
        `${(i / (values.length - 1)) * 60 + 2},${22 - ((v - min) / span) * 18}`
    )
    .join(" ");
  return (
    <svg width={64} height={24} className="shrink-0">
      <polyline points={pts} fill="none" stroke="#b3b8bd" strokeWidth={1.5} />
    </svg>
  );
}

// Teal result bar with a position triangle, per the reference: solid teal when
// in range (triangle above the bar), washed-out bar + red triangle pushed past
// the edge when out of range.
export function RangeBar({
  min,
  max,
  value,
}: {
  min: number;
  max: number;
  value: number;
}) {
  const span = max - min || 1;
  const frac = (value - min) / span;
  const out = frac < 0 || frac > 1;
  const clamped = Math.min(1, Math.max(0, frac));
  const width = 180;
  return (
    <div style={{ width, height: 26 }} className="relative shrink-0">
      <div
        className="absolute"
        style={{
          left: out ? (frac > 1 ? width - 2 : -4) : clamped * (width - 8),
          top: 0,
          width: 0,
          height: 0,
          borderLeft: "5px solid transparent",
          borderRight: "5px solid transparent",
          borderTop: `7px solid ${out ? HU.out : "#1f7a6b"}`,
        }}
      />
      <div
        className="absolute bottom-0 w-full rounded-[2px]"
        style={{ height: 16, background: out ? HU.tealWash : HU.teal }}
      />
    </div>
  );
}

export function StatusDot({ status }: { status: RowStatus }) {
  return (
    <span
      className="inline-block h-2 w-2 shrink-0 rounded-full"
      style={{ background: statusColor(status) }}
    />
  );
}

export function CategoryHeader({ name }: { name: string }) {
  return (
    <div className="flex items-baseline justify-between pb-1 pt-8">
      <h2 className="text-lg">
        <span style={{ color: HU.faint }}>Category: </span>
        <span className="font-semibold" style={{ color: HU.ink }}>
          {name}
        </span>
      </h2>
    </div>
  );
}

// Entire category is collapsible from its header (chevron + click), with an
// optional action slot (upload/connect buttons) that doesn't toggle.
export function CollapsibleCategory({
  name,
  action,
  defaultOpen = true,
  children,
}: {
  name: string;
  action?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section>
      <div className="flex items-end justify-between pt-8">
        <button onClick={() => setOpen(!open)} className="flex items-baseline gap-2 pb-1 text-left">
          <h2 className="text-lg">
            <span style={{ color: HU.faint }}>Category: </span>
            <span className="font-semibold" style={{ color: HU.ink }}>
              {name}
            </span>
          </h2>
          <span
            className="text-sm transition-transform"
            style={{ color: HU.accent, transform: open ? "rotate(180deg)" : "none" }}
          >
            ▾
          </span>
        </button>
        {action && <div className="pb-1">{action}</div>}
      </div>
      {open && children}
    </section>
  );
}

export function ColumnHeads() {
  return (
    <div className="flex items-center gap-4 py-2 text-[11px] font-semibold" style={{ color: HU.ink }}>
      <span className="min-w-0 flex-1 sm:w-52 sm:flex-none sm:shrink-0" />
      <span className="w-28 shrink-0 text-center">Your Result</span>
      <span className="hidden flex-1 sm:block" />
      <span className="hidden w-16 shrink-0 sm:block" />
      <span className="hidden w-32 shrink-0 text-right leading-tight sm:block">
        Normal
        <br />
        Range
      </span>
      <span className="w-6 shrink-0" />
    </div>
  );
}

export function MetricRow({
  name,
  value,
  unit,
  status,
  range,
  rangeText,
  spark,
  children,
}: {
  name: string;
  value: string;
  unit?: string | null;
  status: RowStatus;
  range: { min: number; max: number; value: number } | null;
  rangeText?: string | null;
  spark?: number[];
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ borderTop: `1px solid ${HU.hairline}` }}>
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-4 py-3.5 text-left"
      >
        <span
          className="min-w-0 flex-1 truncate text-[15px] font-medium leading-snug sm:w-52 sm:flex-none sm:shrink-0 sm:whitespace-normal"
          style={{ color: HU.ink }}
        >
          {name}
        </span>
        <span className="flex w-28 shrink-0 items-baseline justify-center gap-1.5">
          <StatusDot status={status} />
          <span className="text-[15px] font-semibold" style={{ color: HU.ink }}>
            {value}
          </span>
          {unit && (
            <span className="text-xs" style={{ color: HU.faint }}>
              {unit}
            </span>
          )}
        </span>
        {/* range bar, sparkline, and range text are desktop-only — on a phone
            they shove the row off-screen; the expanded view has the details */}
        <span className="hidden flex-1 justify-center sm:flex">
          {range ? <RangeBar min={range.min} max={range.max} value={range.value} /> : <span />}
        </span>
        <span className="hidden w-16 shrink-0 sm:block">{spark && <Sparkline values={spark} />}</span>
        <span className="hidden w-32 shrink-0 text-right text-[13px] sm:block" style={{ color: HU.ink }}>
          {rangeText ?? ""}
        </span>
        <span
          className="w-6 shrink-0 text-center transition-transform"
          style={{ color: HU.accent, transform: open ? "rotate(180deg)" : "none" }}
        >
          ▾
        </span>
      </button>
      {open && <div className="pb-6 pl-1 pr-8">{children}</div>}
    </div>
  );
}

// Expanded-row layout: status + big value on the left, trend on the right.
export function ExpandDetail({
  status,
  statusLabel,
  value,
  unit,
  lastUpdated,
  description,
  rangeText,
  trend,
}: {
  status: RowStatus;
  statusLabel: string;
  value: string;
  unit?: string | null;
  lastUpdated?: string | null;
  description?: string | null;
  rangeText?: string | null;
  trend?: React.ReactNode;
}) {
  const c = statusColor(status);
  return (
    <div className="grid gap-6 sm:grid-cols-[240px_1fr]">
      <div>
        <p className="text-sm font-medium" style={{ color: c }}>
          {statusLabel} ✓
        </p>
        <p className="mt-1 text-3xl font-semibold" style={{ color: c }}>
          {value}
          {unit && <span className="ml-1 text-base font-normal">{unit}</span>}
        </p>
        {lastUpdated && (
          <p className="mt-3 text-[13px]" style={{ color: HU.ink }}>
            <span className="font-semibold">Last updated:</span>{" "}
            <span style={{ color: HU.sub }}>{lastUpdated}</span>
          </p>
        )}
        {description && (
          <p className="mt-3 text-[13px] leading-relaxed" style={{ color: HU.sub }}>
            {description}
          </p>
        )}
        {rangeText && (
          <p className="mt-3 text-[13px]" style={{ color: HU.ink }}>
            <span className="font-semibold">Normal Range</span>{" "}
            <span style={{ color: HU.sub }}>{rangeText}</span>
          </p>
        )}
      </div>
      <div>
        <p className="mb-2 text-center text-sm font-semibold" style={{ color: HU.ink }}>
          Trend
        </p>
        {trend ?? (
          <p className="py-8 text-center text-sm" style={{ color: HU.faint }}>
            ↗ More data needed to show trend
          </p>
        )}
      </div>
    </div>
  );
}
