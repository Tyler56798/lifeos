"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function NutritionReportButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function generate() {
    setBusy(true);
    setNote("Analyzing the week…");
    try {
      const res = await fetch("/api/health/nutrition-report", { method: "POST" });
      const data = await res.json();
      if (data.skipped) setNote(data.skipped);
      else if (data.error) setNote(`Error: ${data.error}`);
      else setNote(null);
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
        onClick={generate}
        disabled={busy}
        className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:border-neutral-500 disabled:opacity-40"
      >
        {busy ? "Working…" : "Generate now"}
      </button>
      {note && <span className="text-xs text-neutral-500">{note}</span>}
    </div>
  );
}
