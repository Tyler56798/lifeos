"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function DexaRow({
  id,
  date,
  bodyFatPct,
  leanLb,
  fatLb,
  note,
}: {
  id: string;
  date: string | null;
  bodyFatPct: number | null;
  leanLb: number | null;
  fatLb: number | null;
  note: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [noteVal, setNoteVal] = useState(note ?? "");
  const [dateVal, setDateVal] = useState(date ?? "");
  const [busy, setBusy] = useState(false);

  async function saveEdit() {
    setBusy(true);
    try {
      await fetch("/api/health/dexa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, note: noteVal, date: dateVal || undefined }),
      });
      setEditing(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="text-xs" style={{ color: "#6b7075" }}>
      <div className="flex flex-wrap items-baseline gap-2">
        <span style={{ color: "#17181a", fontWeight: 500 }}>{date ?? "date unknown"}</span>
        <span>
          {bodyFatPct}% bf · {leanLb} lb lean · {fatLb} lb fat
        </span>
        {!editing && (
          <>
            {note && <span className="italic" style={{ color: "#9aa0a6" }}>— {note}</span>}
            <button
              onClick={() => setEditing(true)}
              className="underline underline-offset-2" style={{ color: "#ee5f33" }}
            >
              {note || date ? "edit" : "add note/date"}
            </button>
          </>
        )}
      </div>
      {editing && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateVal}
            onChange={(e) => setDateVal(e.target.value)}
            className="rounded-md border px-2 py-1 text-xs" style={{ borderColor: "#d9d9d9", background: "#fff", color: "#17181a" }}
          />
          <input
            type="text"
            value={noteVal}
            onChange={(e) => setNoteVal(e.target.value)}
            placeholder="Note — e.g. morning, fasted, post-cut"
            className="w-64 rounded-md border px-2 py-1 text-xs" style={{ borderColor: "#d9d9d9", background: "#fff", color: "#17181a" }}
          />
          <button
            onClick={saveEdit}
            disabled={busy}
            className="rounded-md px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40" style={{ background: "#ee5f33" }}
          >
            Save
          </button>
          <button onClick={() => setEditing(false)} style={{ color: "#9aa0a6" }}>
            cancel
          </button>
        </div>
      )}
    </li>
  );
}
