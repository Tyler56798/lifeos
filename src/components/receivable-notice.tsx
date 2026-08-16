"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function ReceivableNotice({
  amount,
  label,
  date,
  owed,
  account,
  direction = "in",
  person,
}: {
  amount: number;
  label: string;
  date: string;
  owed: number;
  account: string;
  direction?: "in" | "out";
  person?: string;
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
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="mb-2">
        {direction === "in" ? (
          <>
            A payment of <strong>{usd.format(amount)}</strong> via &ldquo;{label}&rdquo; arrived on{" "}
            {date} — looks like {person ? <strong>{person}&rsquo;s</strong> : "the"} repayment for
            the {usd.format(owed)} {person ? "they owe" : "owed"}. Mark it off?
          </>
        ) : (
          <>
            A transfer of <strong>{usd.format(amount)}</strong> to &ldquo;{label}&rdquo; went out on{" "}
            {date} — looks like you paid back the {usd.format(owed)} you owed. Mark it settled?
          </>
        )}
      </p>
      <div className="flex gap-2">
        <button
          onClick={() => decide("approve")}
          disabled={busy}
          className="rounded-md bg-[#ee5f33] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
        >
          ✓ Approve mark-off
        </button>
        <button
          onClick={() => decide("dismiss")}
          disabled={busy}
          className="rounded-md border border-[#c5c9cd] px-3 py-1.5 text-xs text-[#3c4043] hover:border-[#9aa0a6] disabled:opacity-40"
        >
          Not this one
        </button>
      </div>
    </div>
  );
}
