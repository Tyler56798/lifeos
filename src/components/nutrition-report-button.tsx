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
        className="rounded-lg border px-3.5 py-2 text-xs font-semibold disabled:opacity-40" style={{ borderColor: "#ee5f33", color: "#ee5f33" }}
      >
        {busy ? "Working…" : "Generate now"}
      </button>
      {note && <span className="text-xs" style={{ color: "#6b7075" }}>{note}</span>}
    </div>
  );
}
