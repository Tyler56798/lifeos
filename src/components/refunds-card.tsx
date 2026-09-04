"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { PendingRefund } from "@/lib/refunds";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const INK = "#17181a";
const SUB = "#6b7075";
const HAIRLINE = "#e9e9e9";

// Money the owner expects back (disputes, downgraded-card fees, returns).
// Not an expense; held as the "Refunds pending" asset until the credit posts
// (auto-matched by merchant + amount on sync) or he taps a button here.
export function RefundsCard({ items, total }: { items: PendingRefund[]; total: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);

  async function act(id: string, action: "received" | "cancel") {
    setBusy(`${id}:${action}`);
    setError(null);
    try {
      const res = await fetch("/api/transactions/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? `Failed (${res.status})`);
        return;
      }
      router.refresh();
    } catch {
      setError("Request failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <p className="text-sm font-semibold" style={{ color: INK }}>
          Refunds pending
        </p>
        <span className="text-lg font-semibold tabular-nums" style={{ color: INK }}>
          {usd.format(total)}
        </span>
      </div>
      {items.length ? (
        <ul className="space-y-1.5">
          {items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
              <span className="w-14 shrink-0 text-xs" style={{ color: SUB }}>
                {new Date(r.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              </span>
              <span className="min-w-0 flex-1 truncate" style={{ color: INK }} title={r.label}>
                {r.label}
              </span>
              <span className="shrink-0 tabular-nums" style={{ color: "#3c4043" }}>
                {usd.format(r.amount)}
              </span>
              <button
                onClick={() => void act(r.id, "received")}
                disabled={busy !== null}
                title="The credit came back (it didn't auto-match)"
                className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-white disabled:opacity-40"
                style={{ background: "#189a5c" }}
              >
                {busy === `${r.id}:received` ? "…" : "Got it ✓"}
              </button>
              <button
                onClick={() => void act(r.id, "cancel")}
                disabled={busy !== null}
                title="Not getting this back — count it as a normal expense"
                className="shrink-0 rounded-md border px-2 py-0.5 text-xs disabled:opacity-40"
                style={{ borderColor: "#d9d9d9", color: SUB }}
              >
                {busy === `${r.id}:cancel` ? "…" : "Not coming"}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs" style={{ color: SUB }}>
          Nothing outstanding. Tap &ldquo;Plan to refund&rdquo; in the reviewer, or file a charge as
          &ldquo;Refund&rdquo;, and it lands here.
        </p>
      )}
      {error && (
        <p className="mt-2 text-xs" style={{ color: "#d64848" }}>
          {error}
        </p>
      )}
      <p className="mt-3 border-t pt-2 text-[11px]" style={{ borderColor: HAIRLINE, color: SUB }}>
        Still counted as expenses · held here as an asset until the money is back · the exact credit
        on the same card clears it automatically
      </p>
    </div>
  );
}
