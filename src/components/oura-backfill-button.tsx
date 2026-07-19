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
        className="rounded-lg border px-3.5 py-2 text-xs font-semibold disabled:opacity-40" style={{ borderColor: "#ee5f33", color: "#ee5f33" }}
      >
        {busy ? "Pulling…" : "Sync full history"}
      </button>
      {note && <span className="text-xs" style={{ color: "#6b7075" }}>{note}</span>}
    </div>
  );
}
