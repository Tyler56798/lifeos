"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function ReceivableNotice({
  amount,
  label,
  date,
  owed,
  account,
}: {
  amount: number;
  label: string;
  date: string;
  owed: number;
  account: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

  async function decide(action: "approve" | "dismiss") {
    setBusy(true);
    try {
      await fetch("/api/receivable/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, account }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-amber-900/60 bg-amber-950/30 p-3 text-sm text-amber-200">
      <p className="mb-2">
        A Zelle of <strong>{usd.format(amount)}</strong> from &ldquo;{label}&rdquo; arrived on{" "}
        {date} — looks like the repayment for the {usd.format(owed)} owed. Mark it off?
      </p>
      <div className="flex gap-2">
        <button
          onClick={() => decide("approve")}
          disabled={busy}
          className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-black hover:opacity-90 disabled:opacity-40"
        >
          ✓ Approve mark-off
        </button>
        <button
          onClick={() => decide("dismiss")}
          disabled={busy}
          className="rounded-md border border-neutral-600 px-3 py-1.5 text-xs text-neutral-300 hover:border-neutral-400 disabled:opacity-40"
        >
          Not this one
        </button>
      </div>
    </div>
  );
}
