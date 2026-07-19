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
    <div className="rounded-lg border border-neutral-900 p-3">
      <div className="mb-1.5 flex flex-wrap items-baseline gap-2 text-xs">
        <span className="text-neutral-300">{date ?? "date unknown"}</span>
        <span className="text-neutral-500">{markers.length} markers</span>
        {!editing && note && <span className="italic text-neutral-500">— {note}</span>}
        {!editing && (
          <button
            onClick={() => setEditing(true)}
            className="text-neutral-500 underline underline-offset-2 hover:text-neutral-300"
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
                className="text-neutral-500 hover:text-neutral-300"
              >
                cancel
              </button>
            </>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="text-neutral-600 hover:text-red-400"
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
            className="rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs"
          />
          <input
            type="text"
            value={noteVal}
            onChange={(e) => setNoteVal(e.target.value)}
            placeholder="Note — e.g. mid-cut, on creatine, fasted draw"
            className="w-64 rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs"
          />
          <button
            onClick={saveEdit}
            disabled={busy}
            className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-black disabled:opacity-40"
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
                m.flag ? "bg-amber-950 text-amber-300" : "bg-neutral-900 text-neutral-400"
              }`}
            >
              {m.name} {m.value}
              {m.unit ? ` ${m.unit}` : ""}
            </span>
          ))}
          {markers.length > 16 && (
            <button
              onClick={() => setExpanded(!expanded)}
              className="rounded px-1.5 py-0.5 text-[11px] text-neutral-500 underline underline-offset-2 hover:text-neutral-300"
            >
              {expanded ? "show fewer" : `+${markers.length - 16} more`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
