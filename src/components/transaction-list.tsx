"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Tx = {
  id: string;
  date: string;
  name: string | null;
  merchant: string | null;
  amount: number;
  plaid_category: string | null;
  budget_category: string | null;
  reviewed: boolean;
  pending: boolean;
  refund_status: "pending" | "refunded" | null;
  account_name: string | null;
};

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const NONE = "__none__";

export function TransactionList({
  transactions,
  categories,
}: {
  transactions: Tx[];
  categories: string[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState(transactions);
  const [savingId, setSavingId] = useState<string | null>(null);

  const unreviewed = rows.filter((t) => !t.reviewed);
  const reviewed = rows.filter((t) => t.reviewed);

  async function planRefund(id: string) {
    setSavingId(id);
    try {
      const res = await fetch("/api/transactions/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setRows((r) => r.map((t) => (t.id === id ? { ...t, refund_status: "pending" } : t)));
        router.refresh();
      }
    } finally {
      setSavingId(null);
    }
  }

  async function save(id: string, category: string | null) {
    setSavingId(id);
    try {
      const res = await fetch("/api/transactions/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, budget_category: category }),
      });
      if (res.ok) {
        setRows((r) =>
          r.map((t) => (t.id === id ? { ...t, budget_category: category, reviewed: true } : t))
        );
        router.refresh();
      }
    } finally {
      setSavingId(null);
    }
  }

  function Row({ t, needsReview }: { t: Tx; needsReview: boolean }) {
    const inflow = t.amount < 0;
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-neutral-900 py-2 text-sm last:border-0">
        <span className="w-20 shrink-0 text-xs text-neutral-500">{t.date}</span>
        <span className="min-w-0 flex-1 truncate">
          {t.merchant ?? t.name ?? "Unknown"}
          {t.pending && <span className="ml-2 text-[10px] uppercase text-neutral-500">pending</span>}
          {t.account_name && (
            <span className="ml-2 hidden text-xs text-neutral-600 sm:inline">{t.account_name}</span>
          )}
        </span>
        <span className={`tabular-nums ${inflow ? "text-emerald-400" : ""}`}>
          {inflow ? "+" : ""}
          {usd.format(Math.abs(t.amount))}
        </span>
        <select
          value={t.budget_category ?? NONE}
          disabled={savingId === t.id}
          onChange={(e) => save(t.id, e.target.value === NONE ? null : e.target.value)}
          className="rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs"
        >
          <option value={NONE}>Other / none</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        {needsReview ? (
          <button
            onClick={() => save(t.id, t.budget_category)}
            disabled={savingId === t.id}
            className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-black hover:opacity-90 disabled:opacity-40"
          >
            ✓ Correct
          </button>
        ) : (
          <span className="text-xs text-neutral-600">reviewed</span>
        )}
        {t.refund_status === "pending" && (
          <span className="rounded bg-amber-950 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-amber-400">
            refund pending
          </span>
        )}
        {t.refund_status === "refunded" && (
          <span className="rounded bg-emerald-950 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-emerald-400">
            refunded
          </span>
        )}
        {t.amount > 0 && !t.refund_status && (
          <button
            onClick={() => planRefund(t.id)}
            disabled={savingId === t.id}
            title="Flag for refund — creates a high-priority task and auto-clears when the credit arrives"
            className="rounded-md border border-neutral-700 px-2 py-1 text-xs text-neutral-400 hover:border-neutral-500 hover:text-neutral-200 disabled:opacity-40"
          >
            ↩ Refund
          </button>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
        <h2 className="mb-2 text-sm font-medium">
          Needs review <span className="text-neutral-500">({unreviewed.length})</span>
        </h2>
        {unreviewed.length ? (
          <ul>
            {unreviewed.map((t) => (
              <Row key={t.id} t={t} needsReview />
            ))}
          </ul>
        ) : (
          <p className="text-xs text-neutral-500">All caught up.</p>
        )}
      </section>

      <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
        <h2 className="mb-2 text-sm font-medium">
          Reviewed <span className="text-neutral-500">({reviewed.length})</span>
        </h2>
        <ul>
          {reviewed.map((t) => (
            <Row key={t.id} t={t} needsReview={false} />
          ))}
        </ul>
      </section>
    </div>
  );
}
