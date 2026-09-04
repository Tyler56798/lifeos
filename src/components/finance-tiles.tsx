"use client";

import { useState } from "react";

// The three hero tiles on /finance (income, expenses, NW change) — each one
// taps open to a full-width breakdown underneath (owner request 2026-09-04).

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export type Line = { date?: string; label: string; amount: number; sub?: string };
export type CategoryLine = { name: string; amount: number; items: Line[] };

export type IncomeDetail = { rows: Line[] };
export type ExpenseDetail = {
  categories: CategoryLine[]; // variable + IOU-charge categories, desc
  fixed: { name: string; amount: number }[];
  paybacks: Line[]; // inflows that reduce expenses (negative amounts)
  refunds: Line[]; // charges expected back: not counted, held as an asset
  uncategorizedCount: number; // charges counted but not reviewed yet
};
export type NwDetail = {
  since: string | null; // "Aug 31" — the previous month's last snapshot day
  baseline: number | null;
  current: number;
  rows: { name: string; from: number; to: number; delta: number }[];
};

type Which = "income" | "expenses" | "nw" | null;

export function FinanceTiles({
  incomeMTD,
  expensesMTD,
  nwChange,
  income,
  expenses,
  nw,
}: {
  incomeMTD: number;
  expensesMTD: number;
  nwChange: number | null;
  income: IncomeDetail;
  expenses: ExpenseDetail;
  nw: NwDetail;
}) {
  const [open, setOpen] = useState<Which>(null);
  const toggle = (w: Which) => setOpen((o) => (o === w ? null : w));

  return (
    <div>
      <div className="grid gap-4 md:grid-cols-3">
        <Tile
          label="Income this month"
          value={usd.format(incomeMTD)}
          active={open === "income"}
          onClick={() => toggle("income")}
        >
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full rounded-full"
              style={{ width: `${Math.min(100, (incomeMTD / 10000) * 100)}%`, background: "#46c08a" }}
            />
          </div>
          <p className="mt-1 text-xs text-white/60">
            {Math.min(100, Math.round((incomeMTD / 10000) * 100))}% of <span>$10,000</span>
          </p>
        </Tile>
        <Tile
          label="Expenses this month"
          value={usd.format(expensesMTD)}
          active={open === "expenses"}
          onClick={() => toggle("expenses")}
        >
          <p className="mt-1 text-xs text-white/60">
            {expenses.paybacks.length
              ? `after ${usd.format(-expenses.paybacks.reduce((s, p) => s + p.amount, 0))} paid back`
              : expenses.uncategorizedCount
                ? `incl. ${expenses.uncategorizedCount} unreviewed`
                : "all charges this month"}
          </p>
        </Tile>
        <Tile
          label="NW change"
          value={nwChange == null ? "—" : signed(nwChange)}
          active={open === "nw"}
          onClick={() => toggle("nw")}
        >
          <p className="mt-1 text-xs text-white/60">{nw.since ? `since ${nw.since}` : "this month"}</p>
        </Tile>
      </div>

      {open && (
        <div
          className="mt-3 rounded-xl p-4 text-sm"
          style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.18)" }}
        >
          {open === "income" && <IncomePanel d={income} total={incomeMTD} />}
          {open === "expenses" && <ExpensePanel d={expenses} total={expensesMTD} />}
          {open === "nw" && <NwPanel d={nw} />}
        </div>
      )}
    </div>
  );
}

function Tile({
  label,
  value,
  active,
  onClick,
  children,
}: {
  label: string;
  value: string;
  active: boolean;
  onClick: () => void;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={active}
      className="min-w-0 rounded-xl p-4 text-left transition-colors"
      style={{
        background: active ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.06)",
        border: `1px solid ${active ? "rgba(255,255,255,0.45)" : "rgba(255,255,255,0.18)"}`,
      }}
    >
      <p className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-white/70">
        {label}
        <span className="text-white/50" aria-hidden>
          {active ? "▴" : "▾"}
        </span>
      </p>
      <p className="mt-1 truncate text-xl font-semibold tabular-nums lg:text-2xl" title={value}>
        {value}
      </p>
      {children}
    </button>
  );
}

function signed(n: number) {
  return `${n < 0 ? "−" : "+"}${usd.format(Math.abs(n))}`;
}

function Row({ line, muted }: { line: Line; muted?: boolean }) {
  return (
    <li className={`flex items-baseline gap-2 ${muted ? "text-white/50" : "text-white/90"}`}>
      {line.date && <span className="w-14 shrink-0 text-xs text-white/50">{fmtDay(line.date)}</span>}
      <span className="min-w-0 flex-1 truncate">
        {line.label}
        {line.sub && <span className="ml-1.5 text-xs text-white/50">{line.sub}</span>}
      </span>
      <span className="shrink-0 tabular-nums">{line.amount < 0 ? `−${usd.format(-line.amount)}` : usd.format(line.amount)}</span>
    </li>
  );
}

function fmtDay(d: string) {
  const dt = new Date(d + "T12:00:00");
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function IncomePanel({ d, total }: { d: IncomeDetail; total: number }) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/60">
        Income this month · {d.rows.length} event{d.rows.length === 1 ? "" : "s"}
      </p>
      {d.rows.length ? (
        <ul className="space-y-1">
          {d.rows.map((r, i) => (
            <Row key={i} line={r} />
          ))}
        </ul>
      ) : (
        <p className="text-white/60">No income logged yet this month.</p>
      )}
      <Total label="Total income" value={usd.format(total)} />
    </div>
  );
}

function ExpensePanel({ d, total }: { d: ExpenseDetail; total: number }) {
  const [openCat, setOpenCat] = useState<string | null>(null);
  const paidBack = d.paybacks.reduce((s, p) => s + p.amount, 0); // negative
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/60">
        Expenses this month · tap a category for its transactions
      </p>
      <ul className="space-y-1">
        {d.fixed.map((f) => (
          <li key={f.name} className="flex items-baseline gap-2 text-white/90">
            <span className="min-w-0 flex-1">
              {f.name} <span className="text-xs text-white/50">fixed</span>
            </span>
            <span className="tabular-nums">{usd.format(f.amount)}</span>
          </li>
        ))}
        {d.categories.map((c) => (
          <li key={c.name}>
            <button
              type="button"
              onClick={() => setOpenCat((o) => (o === c.name ? null : c.name))}
              className="flex w-full items-baseline gap-2 text-left text-white/90"
            >
              <span className="min-w-0 flex-1">
                {c.name}{" "}
                <span className="text-xs text-white/50">
                  {c.items.length} · {openCat === c.name ? "▴" : "▾"}
                </span>
              </span>
              <span className="tabular-nums">{usd.format(c.amount)}</span>
            </button>
            {openCat === c.name && (
              <ul className="mb-2 mt-1 space-y-1 border-l border-white/20 pl-3 text-xs">
                {c.items.map((it, i) => (
                  <Row key={i} line={it} />
                ))}
              </ul>
            )}
          </li>
        ))}
        {d.paybacks.length > 0 && (
          <li className="pt-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-white/60">
              Paid back to you (reduces expenses)
            </p>
            <ul className="mt-1 space-y-1">
              {d.paybacks.map((p, i) => (
                <Row key={i} line={p} />
              ))}
            </ul>
          </li>
        )}
      </ul>
      <Total
        label="Total expenses"
        value={usd.format(total)}
        sub={paidBack ? `after −${usd.format(-paidBack)} paid back` : undefined}
      />
      {d.refunds.length > 0 && (
        <div className="mt-3 border-t border-white/15 pt-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/60">
            Included above, awaiting refund ({usd.format(d.refunds.reduce((s, r) => s + r.amount, 0))}) — held
            as an asset until the credit posts
          </p>
          <ul className="mt-1 space-y-1">
            {d.refunds.map((r, i) => (
              <Row key={i} line={r} muted />
            ))}
          </ul>
        </div>
      )}
      {d.uncategorizedCount > 0 && (
        <div className="mt-3 border-t border-white/15 pt-2">
          <p className="text-xs text-white/60">
            {d.uncategorizedCount} charge{d.uncategorizedCount === 1 ? "" : "s"} counted but not
            reviewed yet — reviewing moves each to its category (or out, if it&apos;s a transfer) ·{" "}
            <a href="/transactions" className="underline underline-offset-2 text-white/80">
              review →
            </a>
          </p>
        </div>
      )}
    </div>
  );
}

function NwPanel({ d }: { d: NwDetail }) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/60">
        Net worth change {d.since ? `since ${d.since}` : "this month"} · by account
      </p>
      {d.baseline == null ? (
        <p className="text-white/60">No month-end snapshot to compare against yet.</p>
      ) : (
        <>
          <ul className="space-y-1">
            {d.rows.map((r) => (
              <li key={r.name} className="flex items-baseline gap-2 text-white/90">
                <span className="min-w-0 flex-1 truncate">
                  {r.name}
                  <span className="ml-1.5 text-xs text-white/50">
                    {usd.format(r.from)} → {usd.format(r.to)}
                  </span>
                </span>
                <span
                  className="shrink-0 tabular-nums"
                  style={{ color: r.delta >= 0 ? "#46c08a" : "#f0876a" }}
                >
                  {signed(r.delta)}
                </span>
              </li>
            ))}
            {d.rows.length === 0 && <li className="text-white/60">No account moved more than $1.</li>}
          </ul>
          <Total
            label={`${usd.format(d.baseline)} → ${usd.format(d.current)}`}
            value={signed(d.current - d.baseline)}
          />
        </>
      )}
    </div>
  );
}

function Total({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="mt-2 flex items-baseline justify-between border-t border-white/15 pt-2 font-semibold text-white">
      <span>
        {label}
        {sub && <span className="ml-2 text-xs font-normal text-white/60">{sub}</span>}
      </span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
