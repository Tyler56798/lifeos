"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Marker = { name: string; value: number; unit?: string; flag?: string | null };

export function PanelRow({
  id,
  date,
  note,
  markers,
}: {
  id: string;
  date: string | null;
  note: string | null;
  markers: Marker[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [noteVal, setNoteVal] = useState(note ?? "");
  const [dateVal, setDateVal] = useState(date ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);

  async function saveEdit() {
    setBusy(true);
    try {
      await fetch("/api/health/panel", {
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

  async function remove() {
    setBusy(true);
    try {
      await fetch("/api/health/panel", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const shown = expanded ? markers : markers.slice(0, 16);

  return (
    <div className="rounded-lg border p-3" style={{ borderColor: "#e9e9e9", background: "#fff" }}>
      <div className="mb-1.5 flex flex-wrap items-baseline gap-2 text-xs">
        <span style={{ color: "#17181a", fontWeight: 500 }}>{date ?? "date unknown"}</span>
        <span style={{ color: "#6b7075" }}>{markers.length} markers</span>
        {!editing && note && <span className="italic" style={{ color: "#9aa0a6" }}>— {note}</span>}
        {!editing && (
          <button
            onClick={() => setEditing(true)}
            className="underline underline-offset-2" style={{ color: "#ee5f33" }}
          >
            {note ? "edit" : "add note/date"}
          </button>
        )}
        <span className="ml-auto flex items-center gap-2">
          {confirmDelete ? (
            <>
              <button
                onClick={remove}
                disabled={busy}
                className="rounded bg-red-500 px-2 py-0.5 text-[11px] font-medium text-white disabled:opacity-40"
              >
                Confirm delete
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                style={{ color: "#9aa0a6" }}
              >
                cancel
              </button>
            </>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="hover:text-red-500" style={{ color: "#9aa0a6" }}
              title="Delete this panel and its PDF"
            >
              delete
            </button>
          )}
        </span>
      </div>

      {editing && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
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
            placeholder="Note — e.g. mid-cut, on creatine, fasted draw"
            className="w-64 rounded-md border px-2 py-1 text-xs" style={{ borderColor: "#d9d9d9", background: "#fff", color: "#17181a" }}
          />
          <button
            onClick={saveEdit}
            disabled={busy}
            className="rounded-md px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40" style={{ background: "#ee5f33" }}
          >
            Save
          </button>
          <button onClick={() => setEditing(false)} className="text-xs text-neutral-500 hover:text-neutral-300">
            cancel
          </button>
        </div>
      )}

      {markers.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {shown.map((m, i) => (
            <span
              key={i}
              className={`rounded px-1.5 py-0.5 text-[11px] ${
                m.flag ? "bg-[#fdecec] text-[#d64848]" : "bg-[#f4f5f6] text-[#565b60]"
              }`}
            >
              {m.name} {m.value}
              {m.unit ? ` ${m.unit}` : ""}
            </span>
          ))}
          {markers.length > 16 && (
            <button
              onClick={() => setExpanded(!expanded)}
              className="rounded px-1.5 py-0.5 text-[11px] underline underline-offset-2" style={{ color: "#ee5f33" }}
            >
              {expanded ? "show fewer" : `+${markers.length - 16} more`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
