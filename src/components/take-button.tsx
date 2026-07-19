"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function TakeButton({ compoundId, taken }: { compoundId: string; taken: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    try {
      await fetch("/api/supplements/take", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ compound_id: compoundId, undo: taken }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      onClick={toggle}
      disabled={busy}
      className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40"
      style={
        taken
          ? { background: "#e7f5ee", color: "#189a5c", border: "1px solid #b5e0cb" }
          : { background: "#ee5f33", color: "#fff", border: "1px solid #ee5f33" }
      }
    >
      {taken ? "✓ Taken" : "Take"}
    </button>
  );
}
