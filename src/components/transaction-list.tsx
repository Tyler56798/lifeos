"use client";

import { useId, useState } from "react";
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
  my_share?: number | null;
  split_allocations?: { name: string; amount: number; settled?: boolean }[] | null;
};

type AllocDraft = { name: string; amount: string };

function parseAllocs(rows: AllocDraft[]): { name: string; amount: number }[] | null {
  const parsed = rows
    .map((r) => ({ name: r.name.trim(), amount: Number(r.amount) }))
    .filter((r) => r.name || r.amount > 0);
  if (!parsed.length) return null;
  if (parsed.some((r) => !r.name || !Number.isFinite(r.amount) || r.amount <= 0)) return null;
  return parsed;
}

// Per-person split editor. Keeps its own draft state (top-level component, so
// typing never remounts the inputs); mirrors drafts up via onChange (quick
// review — a category tap completes the split) or completes itself via onSave
// (row mode, where the category is already chosen).
function AllocEditor({
  amount,
  initial,
  saving,
  knownPeople,
  onChange,
  onSave,
}: {
  amount: number;
  initial: AllocDraft[];
  saving?: boolean;
  knownPeople: string[];
  onChange?: (rows: AllocDraft[]) => void;
  onSave?: (allocs: { name: string; amount: number }[]) => void;
}) {
  const [drafts, setDrafts] = useState<AllocDraft[]>(initial);
  const listId = useId();
  const update = (next: AllocDraft[]) => {
    setDrafts(next);
    onChange?.(next);
  };
  const parsed = parseAllocs(drafts);
  const total = parsed?.reduce((s, a) => s + a.amount, 0) ?? 0;
  const abs = Math.abs(amount);
  const valid = parsed !== null && total > 0 && total <= abs;
  const usdFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

  return (
    <div className="w-full space-y-1.5 rounded-lg border border-[#e9e9e9] bg-[#fafafa] p-2">
      <datalist id={listId}>
        {knownPeople.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      {drafts.map((row, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <input
            type="text"
            list={listId}
            placeholder="Who owes you"
            value={row.name}
            onChange={(e) => update(drafts.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))}
            className="w-36 rounded-md border border-[#d9d9d9] bg-white px-2 py-1 text-xs"
          />
          <span className="text-xs text-[#6b7075]">$</span>
          <input
            type="number"
            min="0.01"
            step="0.01"
            placeholder="0.00"
            value={row.amount}
            onChange={(e) => update(drafts.map((r, j) => (j === i ? { ...r, amount: e.target.value } : r)))}
            className="w-20 rounded-md border border-[#d9d9d9] bg-white px-2 py-1 text-xs tabular-nums"
          />
          {drafts.length > 1 && (
            <button
              onClick={() => update(drafts.filter((_, j) => j !== i))}
              className="px-1 text-xs text-[#9aa0a6] hover:text-[#17181a]"
            >
              ✕
            </button>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => update([...drafts, { name: "", amount: "" }])}
          className="rounded-md border border-[#d9d9d9] px-2 py-1 text-xs text-[#3c4043] hover:border-[#9aa0a6]"
        >
          + person
        </button>
        <span className="text-xs text-[#6b7075]">
          {total > abs
            ? `over by ${usdFmt.format(total - abs)}`
            : `they owe ${usdFmt.format(total)} · your share ${usdFmt.format(abs - total)}`}
        </span>
        {onSave && (
          <button
            onClick={() => parsed && onSave(parsed)}
            disabled={!valid || saving}
            className="ml-auto rounded-md bg-[#ee5f33] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
          >
            Save split
          </button>
        )}
      </div>
    </div>
  );
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const NONE = "__none__";

type Category = { category: string; behavior: string };

function groupCategories(categories: Category[]) {
  const income = categories.filter((c) => c.behavior === "income").map((c) => c.category);
  const expense = categories
    .filter((c) => c.behavior === "expense" || c.behavior === "fixed")
    .map((c) => c.category);
  // "X owe me" = a charge you fronted (counts as your expense until paid);
  // "X payback" = their money coming in (reduces this month's expenses).
  const iou = categories
    .filter((c) => c.behavior === "iou_charge" || c.behavior === "iou_payback")
    .map((c) => c.category)
    .sort();
  const other = categories.filter((c) => c.behavior === "excluded").map((c) => c.category);
  return { income, expense, iou, other };
}

export function TransactionList({
  transactions,
  categories,
  flippingAccounts = [],
  knownPeople = [],
}: {
  transactions: Tx[];
  categories: Category[];
  flippingAccounts?: { id: string; name: string; value: number }[];
  knownPeople?: string[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState(transactions);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [splitWays, setSplitWays] = useState<number | null>(null);
  const [splitAllocs, setSplitAllocs] = useState<AllocDraft[] | null>(null);
  const [rowSplitId, setRowSplitId] = useState<string | null>(null);
  const [rowAllocs, setRowAllocs] = useState<AllocDraft[] | null>(null);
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
          // A plain (re)categorization dissolves any prior split server-side
          r.map((t) =>
            t.id === id ? { ...t, budget_category: category, reviewed: true, my_share: null } : t
          )
        );
        setSplitWays(null);
        router.refresh();
      }
    } finally {
      setSavingId(null);
    }
  }

  async function unreview(id: string) {
    setSavingId(id);
    try {
      const res = await fetch("/api/transactions/unreview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setRows((r) => r.map((t) => (t.id === id ? { ...t, reviewed: false } : t)));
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
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#f0f0f0] py-2 text-sm last:border-0">
        <span className="w-20 shrink-0 text-xs text-[#6b7075]">{t.date}</span>
        <span className="min-w-0 flex-1 truncate">
          {t.merchant ?? t.name ?? "Unknown"}
          {t.pending && <span className="ml-2 text-[10px] uppercase text-[#6b7075]">pending</span>}
          {t.account_name && (
            <span className="ml-2 hidden text-xs text-[#9aa0a6] sm:inline">{t.account_name}</span>
          )}
        </span>
        <span className={`tabular-nums ${inflow ? "text-emerald-600" : ""}`}>
          {inflow ? "+" : ""}
          {usd.format(Math.abs(t.amount))}
        </span>
        <select
          value={t.budget_category ?? NONE}
          disabled={savingId === t.id}
          onChange={(e) => save(t.id, e.target.value === NONE ? null : e.target.value)}
          className="rounded-md border border-[#d9d9d9] bg-[#f4f5f6] px-2 py-1 text-xs"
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
          <optgroup label="IOUs">
            {groupCategories(categories).iou.map((c) => (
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
            className="rounded-md bg-[#ee5f33] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
          >
            ✓ Correct
          </button>
        ) : (
          <button
            onClick={() => unreview(t.id)}
            disabled={savingId === t.id}
            title="Send back to the review queue — category and splits stay until you re-review"
            className="rounded-md border border-[#d9d9d9] px-2 py-1 text-xs text-[#565b60] hover:border-[#9aa0a6] hover:text-[#17181a] disabled:opacity-40"
          >
            ↺ Un-review
          </button>
        )}
        {t.refund_status === "pending" && (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-amber-700">
            refund pending
          </span>
        )}
        {t.refund_status === "refunded" && (
          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-emerald-700">
            refunded
          </span>
        )}
        {t.amount > 0 && !t.refund_status && (
          <button
            onClick={() => planRefund(t.id)}
            disabled={savingId === t.id}
            title="Flag for refund — creates a high-priority task and auto-clears when the credit arrives"
            className="rounded-md border border-[#d9d9d9] px-2 py-1 text-xs text-[#565b60] hover:border-[#9aa0a6] hover:text-[#17181a] disabled:opacity-40"
          >
            ↩ Refund
          </button>
        )}
        {t.my_share != null ? (
          <span className="flex items-center gap-1.5">
            <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-sky-700">
              split · yours {usd.format(Math.abs(t.my_share))}
              {t.split_allocations?.length
                ? ` · ${t.split_allocations
                    .map((a) => `${a.name} $${Number(a.amount).toFixed(2)}${a.settled ? " ✓" : ""}`)
                    .join(", ")}`
                : ""}
            </span>
            <button
              onClick={() => save(t.id, t.budget_category)}
              disabled={savingId === t.id}
              title="Dissolve the split — the full amount counts again and the IOU is backed out"
              className="rounded-md border border-[#d9d9d9] px-2 py-1 text-xs text-[#565b60] hover:border-[#9aa0a6] hover:text-[#17181a] disabled:opacity-40"
            >
              Unsplit
            </button>
          </span>
        ) : rowSplitId === t.id ? (
          <span className="flex items-center gap-1">
            {!rowAllocs && (
              <>
                <span className="text-xs text-[#6b7075]">ways:</span>
                {[2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    onClick={() => saveSplit(t.id, { ways: n }, t.budget_category)}
                    disabled={savingId === t.id}
                    className="rounded-md border border-[#d9d9d9] px-2 py-1 text-xs text-[#3c4043] hover:border-[#9aa0a6] disabled:opacity-40"
                  >
                    {n}
                  </button>
                ))}
                {t.amount > 0 && (
                  <button
                    onClick={() => setRowAllocs([{ name: "", amount: "" }])}
                    className="rounded-md border border-[#d9d9d9] px-2 py-1 text-xs text-[#3c4043] hover:border-[#9aa0a6]"
                  >
                    by name…
                  </button>
                )}
              </>
            )}
            <button
              onClick={() => {
                setRowSplitId(null);
                setRowAllocs(null);
              }}
              className="px-1 text-xs text-[#9aa0a6] hover:text-[#17181a]"
            >
              ✕
            </button>
          </span>
        ) : (
          <button
            onClick={() => setRowSplitId(t.id)}
            disabled={savingId === t.id}
            title={
              t.amount < 0
                ? "Split shared income — the others' cut moves to 'I owe roommate'"
                : "Split this charge — the others' share shows up on the IOU list until you mark it paid"
            }
            className="rounded-md border border-[#d9d9d9] px-2 py-1 text-xs text-[#565b60] hover:border-[#9aa0a6] hover:text-[#17181a] disabled:opacity-40"
          >
            ⑂ Split
          </button>
        )}
        {rowSplitId === t.id && rowAllocs && t.amount > 0 && (
          <AllocEditor
            amount={t.amount}
            initial={rowAllocs}
            saving={savingId === t.id}
            knownPeople={knownPeople}
            onSave={(allocs) => saveSplit(t.id, { allocations: allocs }, t.budget_category)}
          />
        )}
      </li>
    );
  }

  const current = unreviewed[0];
  // Un-reviewing can grow the queue past the initial count — keep the counter sane
  const total = Math.max(transactions.filter((t) => !t.reviewed).length, unreviewed.length);
  const done = total - unreviewed.length;
  const groups = groupCategories(categories);

  async function saveSplit(
    id: string,
    opts: { ways?: number; allocations?: { name: string; amount: number }[] },
    category: string | null
  ) {
    setSavingId(id);
    try {
      const res = await fetch("/api/transactions/split", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...opts, budget_category: category }),
      });
      if (res.ok) {
        const tx = rows.find((t) => t.id === id);
        if (category === "Flipping income" && tx && tx.amount < 0 && soldItems.length > 0) {
          setSoldPrompt(true);
        }
        setRows((r) =>
          r.map((t) => {
            if (t.id !== id) return t;
            const allocTotal = opts.allocations?.reduce((s, a) => s + a.amount, 0);
            return {
              ...t,
              budget_category: category,
              reviewed: true,
              my_share:
                allocTotal != null
                  ? Number((t.amount - allocTotal).toFixed(2))
                  : Number((t.amount / (opts.ways ?? 2)).toFixed(2)),
              split_allocations:
                opts.allocations?.map((a) => ({ ...a, settled: false })) ?? null,
            };
          })
        );
        setSplitWays(null);
        setSplitAllocs(null);
        setRowSplitId(null);
        setRowAllocs(null);
        router.refresh();
      }
    } finally {
      setSavingId(null);
    }
  }

  function CategoryButton({ c, accent }: { c: string; accent?: "income" }) {
    if (!current) return null;
    const selected = current.budget_category === c;
    const parsedAllocs = splitAllocs ? parseAllocs(splitAllocs) : null;
    const allocs =
      parsedAllocs &&
      parsedAllocs.reduce((s, a) => s + a.amount, 0) <= Math.abs(current.amount)
        ? parsedAllocs
        : null;
    return (
      <button
        onClick={() =>
          allocs
            ? saveSplit(current.id, { allocations: allocs }, c)
            : splitWays
              ? saveSplit(current.id, { ways: splitWays }, c)
              : save(current.id, c)
        }
        disabled={savingId === current.id}
        className={`rounded-lg px-3 py-2 text-sm transition-colors disabled:opacity-40 ${
          selected
            ? "bg-[#17181a] font-medium text-white"
            : accent === "income"
              ? "border border-emerald-900 text-emerald-700 hover:border-emerald-700 hover:text-emerald-800"
              : "border border-[#d9d9d9] text-[#3c4043] hover:border-[#9aa0a6] hover:text-[#17181a]"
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
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm">
          <p className="mb-2 text-emerald-800">
            Flipping income logged — did you sell one of these items from your flipping inventory?
            Picking one zeroes its account.
          </p>
          <div className="flex flex-wrap gap-2">
            {soldItems.map((i) => (
              <button
                key={i.id}
                onClick={() => markSold(i.id)}
                className="rounded-lg border border-emerald-400 px-3 py-1.5 text-xs text-emerald-800 hover:border-emerald-500"
              >
                {i.name} (${i.value.toFixed(0)})
              </button>
            ))}
            <button
              onClick={() => setSoldPrompt(false)}
              className="rounded-lg border border-[#d9d9d9] px-3 py-1.5 text-xs text-[#565b60] hover:border-[#9aa0a6]"
            >
              No — something else
            </button>
          </div>
        </div>
      )}
      {current && (
        <section className="rounded-xl border border-[#d9d9d9] bg-white p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-medium">Quick review</h2>
            <span className="text-xs tabular-nums text-[#6b7075]">
              {done + 1} / {total}
            </span>
          </div>

          <div className="mb-1 flex items-baseline justify-between gap-4">
            <p className="truncate text-lg font-medium">
              {current.merchant ?? current.name ?? "Unknown"}
            </p>
            <p
              className={`shrink-0 text-lg font-semibold tabular-nums ${
                current.amount < 0 ? "text-emerald-600" : ""
              }`}
            >
              {current.amount < 0 ? "+" : "−"}
              {usd.format(Math.abs(current.amount))}
            </p>
          </div>
          <p className="mb-4 text-xs text-[#6b7075]">
            {current.date}
            {current.account_name && ` · ${current.account_name}`}
            {current.pending && " · pending"}
            {current.plaid_category && ` · Plaid: ${current.plaid_category.replaceAll("_", " ").toLowerCase()}`}
          </p>

          <div className="space-y-3">
            {current.amount < 0 && (
              <div>
                <p className="mb-1.5 text-[11px] uppercase tracking-wider text-emerald-600">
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
              <p className="mb-1.5 text-[11px] uppercase tracking-wider text-[#6b7075]">
                Expenses
              </p>
              <div className="flex flex-wrap gap-2">
                {groups.expense.map((c) => (
                  <CategoryButton key={c} c={c} />
                ))}
              </div>
            </div>
            {groups.iou.length > 0 && (
              <div>
                <p className="mb-1.5 text-[11px] uppercase tracking-wider text-[#6b7075]">
                  IOUs <span className="normal-case tracking-normal">· &ldquo;owe me&rdquo; = you fronted it · &ldquo;payback&rdquo; = they paid you</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {groups.iou.map((c) => (
                    <CategoryButton key={c} c={c} />
                  ))}
                </div>
              </div>
            )}
            <div>
              <p className="mb-1.5 text-[11px] uppercase tracking-wider text-[#6b7075]">
                Other
              </p>
              <div className="flex flex-wrap gap-2">
                {groups.other.map((c) => (
                  <CategoryButton key={c} c={c} />
                ))}
              </div>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#e9e9e9] p-2">
            <span className="text-xs text-[#6b7075]">Split between</span>
            {[2, 3, 4, 5].map((n) => (
              <button
                key={n}
                onClick={() => {
                  setSplitWays(splitWays === n ? null : n);
                  setSplitAllocs(null);
                }}
                className={`rounded-md px-2.5 py-1 text-xs ${
                  splitWays === n
                    ? "bg-[#17181a] font-medium text-white"
                    : "border border-[#d9d9d9] text-[#3c4043] hover:border-[#9aa0a6]"
                }`}
              >
                {n}
              </button>
            ))}
            {current.amount > 0 && (
              <button
                onClick={() => {
                  setSplitAllocs(splitAllocs ? null : [{ name: "", amount: "" }]);
                  setSplitWays(null);
                }}
                className={`rounded-md px-2.5 py-1 text-xs ${
                  splitAllocs
                    ? "bg-[#17181a] font-medium text-white"
                    : "border border-[#d9d9d9] text-[#3c4043] hover:border-[#9aa0a6]"
                }`}
              >
                by name…
              </button>
            )}
            <span className="text-xs text-[#6b7075]">
              {(() => {
                const abs = Math.abs(current.amount);
                if (splitAllocs) {
                  return "name each person and their share, then tap a category for your share";
                }
                if (!splitWays) {
                  return current.amount < 0
                    ? "people — shared income (couch sale etc.), then tap a category"
                    : "people, then tap a category";
                }
                const mine = (abs / splitWays).toFixed(2);
                const rest = (abs - abs / splitWays).toFixed(2);
                return current.amount < 0
                  ? `people — your share +$${mine}, you owe roommate $${rest} → now tap a category`
                  : `people — your share $${mine}, friends owe $${rest} → now tap a category for your share`;
              })()}
            </span>
            {splitAllocs && (
              <AllocEditor
                key={current.id}
                amount={current.amount}
                initial={splitAllocs}
                knownPeople={knownPeople}
                onChange={setSplitAllocs}
              />
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={() => save(current.id, null)}
              disabled={savingId === current.id}
              className={`rounded-lg px-3 py-2 text-sm transition-colors disabled:opacity-40 ${
                current.budget_category === null
                  ? "bg-[#17181a] font-medium text-white"
                  : "border border-[#d9d9d9] text-[#565b60] hover:border-[#9aa0a6] hover:text-[#17181a]"
              }`}
            >
              Other / none{current.budget_category === null && " ✓"}
            </button>
            {current.amount > 0 && (
              <button
                onClick={() => planRefund(current.id)}
                disabled={savingId === current.id}
                className="rounded-lg border border-amber-400 px-3 py-2 text-sm text-amber-700 hover:border-amber-500 disabled:opacity-40"
              >
                ↩ Plan to refund
              </button>
            )}
          </div>
          <p className="mt-3 text-[11px] text-[#9aa0a6]">
            Tapping a category confirms it and moves to the next one. The suggested category is
            highlighted — tap it to approve as-is.
          </p>
        </section>
      )}

      <section className="rounded-xl border border-[#e9e9e9] bg-white p-5">
        <h2 className="mb-2 text-sm font-medium">
          Needs review <span className="text-[#6b7075]">({unreviewed.length})</span>
        </h2>
        {unreviewed.length ? (
          <ul>
            {unreviewed.map((t) => (
              <Row key={t.id} t={t} needsReview />
            ))}
          </ul>
        ) : (
          <p className="text-xs text-[#6b7075]">All caught up.</p>
        )}
      </section>

      <section className="rounded-xl border border-[#e9e9e9] bg-white p-5">
        <h2 className="mb-2 text-sm font-medium">
          Reviewed <span className="text-[#6b7075]">({reviewed.length})</span>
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
