"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { HU } from "@/lib/palette";
import type { GymDay, GymExercise, GymSet, OverloadHint } from "@/lib/gym";

// ---------- Day picker ----------
export function GymDayPicker({
  days,
  selectedId,
  scheduledId,
}: {
  days: GymDay[];
  selectedId: string | null;
  scheduledId: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function pick(dayId: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/gym/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ day_id: dayId }),
      });
      if (res.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      {days.map((d) => {
        const selected = d.id === selectedId;
        return (
          <button
            key={d.id}
            onClick={() => pick(d.id)}
            disabled={busy || selected}
            className="rounded-lg px-3 py-2 text-sm transition-colors disabled:cursor-default"
            style={
              selected
                ? { background: HU.ink, color: "#fff", fontWeight: 500 }
                : { border: `1px solid ${HU.hairline}`, color: HU.sub }
            }
          >
            {d.name}
            {d.id === scheduledId && !selected && (
              <span className="ml-1.5 text-[10px] uppercase tracking-wide" style={{ color: HU.accent }}>
                today
              </span>
            )}
            {selected && " ✓"}
          </button>
        );
      })}
    </div>
  );
}

// ---------- Mark the whole day done ----------
export function CompleteDayButton({ dayId, remaining }: { dayId: string; remaining: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function complete() {
    setBusy(true);
    try {
      const res = await fetch("/api/gym/complete-day", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ day_id: dayId }),
      });
      if (res.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (remaining <= 0) {
    return (
      <span className="rounded-lg px-3 py-2 text-xs font-semibold" style={{ color: HU.optimal }}>
        ✓ Day complete
      </span>
    );
  }
  return (
    <button
      onClick={complete}
      disabled={busy}
      title="Logs every remaining set at its working weight and target reps — sets you already checked off stay as entered"
      className="rounded-lg px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-40"
      style={{ background: HU.optimal }}
    >
      {busy ? "Logging…" : "✓ Mark whole day done"}
    </button>
  );
}

// ---------- Exercise card with per-set check-off ----------
export function ExerciseCard({
  exercise,
  todaySets,
  lastSets,
  hint,
}: {
  exercise: GymExercise;
  todaySets: GymSet[];
  lastSets: GymSet[];
  hint: OverloadHint;
}) {
  const router = useRouter();
  const [busySet, setBusySet] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);

  const loggedByNumber = new Map(todaySets.map((s) => [s.set_number, s]));
  const rowCount = Math.max(exercise.target_sets, todaySets.length ? Math.max(...todaySets.map((s) => s.set_number)) : 0);
  const doneCount = todaySets.length;
  const allDone = doneCount >= exercise.target_sets;

  const [working, setWorking] = useState<number | null>(
    exercise.current_weight != null ? Number(exercise.current_weight) : null
  );
  const [savingWeight, setSavingWeight] = useState(false);

  const [drafts, setDrafts] = useState<Record<number, { weight: string; reps: string }>>({});
  const draft = (n: number) => {
    const logged = loggedByNumber.get(n);
    const fallbackWeight =
      working ?? hint.suggestedWeight ?? lastSets[Math.min(n, lastSets.length) - 1]?.weight ?? null;
    return (
      drafts[n] ?? {
        weight: logged ? String(logged.weight) : fallbackWeight != null ? String(fallbackWeight) : "",
        reps: logged ? String(logged.reps) : "",
      }
    );
  };

  async function stepWeight(dir: 1 | -1) {
    const inc = Number(exercise.increment_lb) || 5;
    const base = working ?? hint.suggestedWeight ?? 0;
    const next = Math.max(0, Math.round((base + dir * inc) * 2) / 2);
    setWorking(next);
    setSavingWeight(true);
    try {
      await fetch("/api/gym/exercise", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exercise_id: exercise.id, current_weight: next }),
      });
      setDrafts({}); // unlogged rows pick up the new working weight
    } finally {
      setSavingWeight(false);
    }
  }

  async function check(n: number) {
    const d = draft(n);
    const weight = Number(d.weight);
    const reps = Number(d.reps);
    if (!Number.isFinite(weight) || weight < 0 || !Number.isInteger(reps) || reps < 1) return;
    setBusySet(n);
    try {
      const res = await fetch("/api/gym/set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exercise_id: exercise.id, set_number: n, weight, reps }),
      });
      if (res.ok) router.refresh();
    } finally {
      setBusySet(null);
    }
  }

  async function undo(n: number) {
    setBusySet(n);
    try {
      const res = await fetch("/api/gym/set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exercise_id: exercise.id, set_number: n, undo: true }),
      });
      if (res.ok) router.refresh();
    } finally {
      setBusySet(null);
    }
  }

  const repRange =
    exercise.rep_low && exercise.rep_high
      ? exercise.rep_low === exercise.rep_high
        ? `${exercise.rep_high}`
        : `${exercise.rep_low}–${exercise.rep_high}`
      : exercise.rep_high
        ? `≤${exercise.rep_high}`
        : exercise.rep_low
          ? `${exercise.rep_low}+`
          : null;

  return (
    <div
      className="rounded-xl p-4"
      style={{ border: `1px solid ${HU.hairline}`, opacity: allDone ? 0.72 : 1 }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold" style={{ color: HU.ink }}>
          {allDone && <span style={{ color: HU.optimal }}>✓ </span>}
          {exercise.name}
          {exercise.muscle_group && (
            <span className="ml-2 text-[10px] uppercase tracking-wide" style={{ color: HU.faint }}>
              {exercise.muscle_group}
            </span>
          )}
        </p>
        <p className="text-xs tabular-nums" style={{ color: HU.sub }}>
          {doneCount}/{exercise.target_sets} sets{repRange ? ` · ${repRange} reps` : ""}
        </p>
      </div>

      <p
        className="mt-1 text-xs font-medium"
        style={{ color: hint.kind === "add" ? "#b8763a" : hint.kind === "beat" ? HU.sub : HU.faint }}
      >
        {hint.kind === "add" ? "▲ " : ""}
        {hint.text}
      </p>

      <div className="mt-2 flex items-center gap-2 text-sm">
        <span className="text-xs" style={{ color: HU.faint }}>
          Working weight
        </span>
        <button
          onClick={() => stepWeight(-1)}
          disabled={savingWeight}
          className="h-7 w-7 rounded-md border text-base leading-none disabled:opacity-40"
          style={{ borderColor: HU.hairline, color: HU.sub }}
        >
          −
        </button>
        <span className="min-w-14 text-center font-semibold tabular-nums" style={{ color: HU.ink }}>
          {working != null ? `${working % 1 ? working : Math.round(working)} lb` : "—"}
        </span>
        <button
          onClick={() => stepWeight(1)}
          disabled={savingWeight}
          className="h-7 w-7 rounded-md border text-base leading-none disabled:opacity-40"
          style={{ borderColor: HU.hairline, color: HU.sub }}
        >
          +
        </button>
        <span className="text-[10px]" style={{ color: HU.faint }}>
          ±{Number(exercise.increment_lb) % 1 ? exercise.increment_lb : Math.round(Number(exercise.increment_lb))} lb
          {exercise.equipment ? ` · ${exercise.equipment}` : ""}
        </span>
      </div>

      <div className="mt-2 space-y-1.5">
        {Array.from({ length: rowCount }, (_, i) => i + 1).map((n) => {
          const logged = loggedByNumber.get(n);
          const d = draft(n);
          return (
            <div key={n} className="flex items-center gap-2 text-sm">
              <span className="w-9 shrink-0 text-xs" style={{ color: HU.faint }}>
                Set {n}
              </span>
              {logged ? (
                <>
                  <span className="tabular-nums font-medium" style={{ color: HU.ink }}>
                    {Number(logged.weight) % 1 ? logged.weight : Math.round(Number(logged.weight))} lb ×{" "}
                    {logged.reps}
                  </span>
                  <button
                    onClick={() => undo(n)}
                    disabled={busySet === n}
                    className="ml-auto text-xs hover:opacity-70 disabled:opacity-40"
                    style={{ color: HU.faint }}
                  >
                    ↺ undo
                  </button>
                </>
              ) : (
                <>
                  <input
                    inputMode="decimal"
                    placeholder="lb"
                    value={d.weight}
                    onChange={(e) => setDrafts((p) => ({ ...p, [n]: { ...d, weight: e.target.value } }))}
                    className="w-16 rounded-md border px-2 py-1 text-sm tabular-nums"
                    style={{ borderColor: HU.hairline }}
                  />
                  <span className="text-xs" style={{ color: HU.faint }}>×</span>
                  <input
                    inputMode="numeric"
                    placeholder={repRange ?? "reps"}
                    value={d.reps}
                    onChange={(e) => setDrafts((p) => ({ ...p, [n]: { ...d, reps: e.target.value } }))}
                    className="w-14 rounded-md border px-2 py-1 text-sm tabular-nums"
                    style={{ borderColor: HU.hairline }}
                  />
                  <button
                    onClick={() => check(n)}
                    disabled={busySet === n || !d.reps}
                    className="ml-auto rounded-md px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40"
                    style={{ background: HU.accent }}
                  >
                    ✓ Done
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>

      {exercise.notes && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="mt-2 text-left text-xs hover:opacity-70"
          style={{ color: HU.faint }}
        >
          {expanded ? exercise.notes : `📝 ${exercise.notes.slice(0, 60)}${exercise.notes.length > 60 ? "… (tap)" : ""}`}
        </button>
      )}
    </div>
  );
}

// ---------- Notes import ----------
export function GymImport({ hasRoutine }: { hasRoutine: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(!hasRoutine);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setNote("Parsing your notes…");
    try {
      const res = await fetch("/api/gym/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
      });
      const data = await res.json();
      if (data.error) setNote(`Error: ${data.error}`);
      else {
        setNote(`Imported ${data.days} days, ${data.exercises} exercises.`);
        setNotes("");
        router.refresh();
      }
    } catch {
      setNote("Failed — try again");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg border px-3.5 py-2 text-xs font-semibold"
        style={{ borderColor: HU.accent, color: HU.accent }}
      >
        {hasRoutine ? "Re-import routine notes" : "+ Import routine notes"}
      </button>
    );
  }

  return (
    <div className="w-full rounded-xl p-4" style={{ border: `1px solid ${HU.hairline}` }}>
      <p className="mb-2 text-sm font-semibold" style={{ color: HU.ink }}>
        Paste your workout notes
      </p>
      <p className="mb-2 text-xs" style={{ color: HU.sub }}>
        Raw notes are fine — &ldquo;chest: incline db press 4x8-12, cable flys 3x12…&rdquo;. Claude
        structures them into your split days. {hasRoutine && "Re-importing replaces the current split but keeps all lift history."}
      </p>
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={8}
        className="w-full rounded-lg border p-3 text-sm"
        style={{ borderColor: HU.hairline }}
        placeholder={"Monday — Chest\nIncline DB press 4x8-12\nCable flys 3x12-15 (seat at 4)\n..."}
      />
      <div className="mt-2 flex items-center gap-2">
        <button
          onClick={run}
          disabled={busy || notes.trim().length < 10}
          className="rounded-lg px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-40"
          style={{ background: HU.accent }}
        >
          {busy ? "Working…" : "Import"}
        </button>
        {hasRoutine && (
          <button onClick={() => setOpen(false)} className="text-xs" style={{ color: HU.faint }}>
            Cancel
          </button>
        )}
        {note && (
          <span className="text-xs" style={{ color: HU.sub }}>
            {note}
          </span>
        )}
      </div>
    </div>
  );
}
