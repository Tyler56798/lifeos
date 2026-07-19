"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function OuraBackfillButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function backfill() {
    setBusy(true);
    setNote("Pulling full ring history — can take a minute…");
    try {
      const res = await fetch("/api/oura/backfill", { method: "POST" });
      const data = await res.json();
      if (data.error) setNote(`Error: ${data.error}`);
      else if (data.skipped) setNote(data.skipped);
      else setNote(`Done — ${data.days} days of data`);
      router.refresh();
    } catch {
      setNote("Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={backfill}
        disabled={busy}
        className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:border-neutral-500 disabled:opacity-40"
      >
        {busy ? "Pulling…" : "Sync full history"}
      </button>
      {note && <span className="text-xs text-neutral-500">{note}</span>}
    </div>
  );
}
