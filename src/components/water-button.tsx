"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function WaterButton({
  bottleOz,
  canUndo,
}: {
  bottleOz: number | null;
  canUndo: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await fetch("/api/water/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={() => send({})}
        disabled={busy || !bottleOz}
        title={bottleOz ? `Log one ${bottleOz} oz bottle` : "Tell chat your bottle size first"}
        className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40"
        style={{ background: "#2f6fb3", color: "#fff", border: "1px solid #2f6fb3" }}
      >
        + Bottle{bottleOz ? ` (${bottleOz} oz)` : ""}
      </button>
      {canUndo && (
        <button
          onClick={() => send({ undo: true })}
          disabled={busy}
          className="rounded-lg px-2 py-1.5 text-xs font-medium transition-colors disabled:opacity-40"
          style={{ background: "#f4f5f6", color: "#6b7075", border: "1px solid #e9e9e9" }}
        >
          Undo
        </button>
      )}
    </div>
  );
}
