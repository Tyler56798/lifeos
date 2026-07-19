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

type Category = { category: string; behavior: string };

function groupCategories(categories: Category[]) {
  const income = categories.filter((c) => c.behavior === "income").map((c) => c.category);
  const expense = categories
    .filter((c) => c.behavior === "expense" || c.behavior === "fixed")
    .map((c) => c.category);
  const other = categories.filter((c) => c.behavior === "excluded").map((c) => c.category);
  return { income, expense, other };
}

export function TransactionList({
  transactions,
  categories,
  flippingAccounts = [],
}: {
  transactions: Tx[];
  categories: Category[];
  flippingAccounts?: { id: string; name: string; value: number }[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState(transactions);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [splitWays, setSplitWays] = useState<number | null>(null);
  const [soldPrompt, setSoldPrompt] = useState(false);
  const [soldItems, setSoldItems] = useState(flippingAccounts);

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
        const tx = rows.find((t) => t.id === id);
        if (category === "Flipping income" && tx && tx.amount < 0 && soldItems.length > 0) {
          setSoldPrompt(true);
        }
        setRows((r) =>
          r.map((t) => (t.id === id ? { ...t, budget_category: category, reviewed: true } : t))
        );
        setSplitWays(null);
        router.refresh();
      }
    } finally {
      setSavingId(null);
    }
  }

  async function markSold(accountId: string) {
    const res = await fetch("/api/flipping/sold", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account_id: accountId }),
    });
    if (res.ok) {
      setSoldItems((items) => items.filter((i) => i.id !== accountId));
      setSoldPrompt(false);
      router.refresh();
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
          <optgroup label="Income">
            {groupCategories(categories).income.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </optgroup>
          <optgroup label="Expenses">
            {groupCategories(categories).expense.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </optgroup>
          <optgroup label="Other">
            {groupCategories(categories).other.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </optgroup>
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

  const current = unreviewed[0];
  const total = transactions.filter((t) => !t.reviewed).length;
  const done = total - unreviewed.length;
  const groups = groupCategories(categories);

  async function saveSplit(id: string, ways: number, category: string | null) {
    setSavingId(id);
    try {
      const res = await fetch("/api/transactions/split", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ways, budget_category: category }),
      });
      if (res.ok) {
        setRows((r) =>
          r.map((t) => (t.id === id ? { ...t, budget_category: category, reviewed: true } : t))
        );
        setSplitWays(null);
        router.refresh();
      }
    } finally {
      setSavingId(null);
    }
  }

  function CategoryButton({ c, accent }: { c: string; accent?: "income" }) {
    if (!current) return null;
    const selected = current.budget_category === c;
    return (
      <button
        onClick={() => (splitWays ? saveSplit(current.id, splitWays, c) : save(current.id, c))}
        disabled={savingId === current.id}
        className={`rounded-lg px-3 py-2 text-sm transition-colors disabled:opacity-40 ${
          selected
            ? "bg-white font-medium text-black"
            : accent === "income"
              ? "border border-emerald-900 text-emerald-300 hover:border-emerald-700 hover:text-emerald-200"
              : "border border-neutral-700 text-neutral-300 hover:border-neutral-500 hover:text-white"
        }`}
      >
        {c}
        {selected && " ✓"}
      </button>
    );
  }

  return (
    <div className="space-y-6">
      {soldPrompt && (
        <div className="rounded-xl border border-emerald-900/60 bg-emerald-950/20 p-4 text-sm">
          <p className="mb-2 text-emerald-200">
            Flipping income logged — did you sell one of these items from your flipping inventory?
            Picking one zeroes its account.
          </p>
          <div className="flex flex-wrap gap-2">
            {soldItems.map((i) => (
              <button
                key={i.id}
                onClick={() => markSold(i.id)}
                className="rounded-lg border border-emerald-800 px-3 py-1.5 text-xs text-emerald-200 hover:border-emerald-600"
              >
                {i.name} (${i.value.toFixed(0)})
              </button>
            ))}
            <button
              onClick={() => setSoldPrompt(false)}
              className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-400 hover:border-neutral-500"
            >
              No — something else
            </button>
          </div>
        </div>
      )}
      {current && (
        <section className="rounded-xl border border-neutral-700 bg-neutral-950 p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-medium">Quick review</h2>
            <span className="text-xs tabular-nums text-neutral-500">
              {done + 1} / {total}
            </span>
          </div>

          <div className="mb-1 flex items-baseline justify-between gap-4">
            <p className="truncate text-lg font-medium">
              {current.merchant ?? current.name ?? "Unknown"}
            </p>
            <p
              className={`shrink-0 text-lg font-semibold tabular-nums ${
                current.amount < 0 ? "text-emerald-400" : ""
              }`}
            >
              {current.amount < 0 ? "+" : "−"}
              {usd.format(Math.abs(current.amount))}
            </p>
          </div>
          <p className="mb-4 text-xs text-neutral-500">
            {current.date}
            {current.account_name && ` · ${current.account_name}`}
            {current.pending && " · pending"}
            {current.plaid_category && ` · Plaid: ${current.plaid_category.replaceAll("_", " ").toLowerCase()}`}
          </p>

          <div className="space-y-3">
            {current.amount < 0 && (
              <div>
                <p className="mb-1.5 text-[11px] uppercase tracking-wider text-emerald-500">
                  Income
                </p>
                <div className="flex flex-wrap gap-2">
                  {groups.income.map((c) => (
                    <CategoryButton key={c} c={c} accent="income" />
                  ))}
                </div>
              </div>
            )}
            <div>
              <p className="mb-1.5 text-[11px] uppercase tracking-wider text-neutral-500">
                Expenses
              </p>
              <div className="flex flex-wrap gap-2">
                {groups.expense.map((c) => (
                  <CategoryButton key={c} c={c} />
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-[11px] uppercase tracking-wider text-neutral-500">
                Other
              </p>
              <div className="flex flex-wrap gap-2">
                {groups.other.map((c) => (
                  <CategoryButton key={c} c={c} />
                ))}
              </div>
            </div>
          </div>
          {current.amount > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-neutral-800 p-2">
              <span className="text-xs text-neutral-500">Split between</span>
              {[2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  onClick={() => setSplitWays(splitWays === n ? null : n)}
                  className={`rounded-md px-2.5 py-1 text-xs ${
                    splitWays === n
                      ? "bg-white font-medium text-black"
                      : "border border-neutral-700 text-neutral-300 hover:border-neutral-500"
                  }`}
                >
                  {n}
                </button>
              ))}
              <span className="text-xs text-neutral-500">
                {splitWays
                  ? `people — your share $${(current.amount / splitWays).toFixed(2)}, friends owe $${(current.amount - current.amount / splitWays).toFixed(2)} → now tap a category for your share`
                  : "people, then tap a category"}
              </span>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={() => save(current.id, null)}
              disabled={savingId === current.id}
              className={`rounded-lg px-3 py-2 text-sm transition-colors disabled:opacity-40 ${
                current.budget_category === null
                  ? "bg-white font-medium text-black"
                  : "border border-neutral-700 text-neutral-400 hover:border-neutral-500 hover:text-white"
              }`}
            >
              Other / none{current.budget_category === null && " ✓"}
            </button>
            {current.amount > 0 && (
              <button
                onClick={() => planRefund(current.id)}
                disabled={savingId === current.id}
                className="rounded-lg border border-amber-900 px-3 py-2 text-sm text-amber-400 hover:border-amber-700 disabled:opacity-40"
              >
                ↩ Plan to refund
              </button>
            )}
          </div>
          <p className="mt-3 text-[11px] text-neutral-600">
            Tapping a category confirms it and moves to the next one. The suggested category is
            highlighted — tap it to approve as-is.
          </p>
        </section>
      )}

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
