"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { HU } from "@/lib/palette";
import { TakeButton } from "@/components/take-button";
import {
  COMPOUND_CATEGORIES,
  cycleStatus,
  dueOn,
  type Compound,
  type CompoundCategory,
} from "@/lib/supplements";

// The protocol: every active compound grouped by category, with today's Take
// button, inline edit, add, and retire. Shared by the owner and the coach —
// the API writes to the owner's rows for both.
type Form = {
  id?: string;
  name: string;
  category: CompoundCategory;
  dose: string;
  unit: string;
  timing: string;
  instructions: string;
  schedule: "daily" | "weekdays";
  cycle_weeks_on: string;
  cycle_weeks_off: string;
  cycle_started: string;
};

const EMPTY: Form = {
  name: "",
  category: "supplement",
  dose: "",
  unit: "mg",
  timing: "",
  instructions: "",
  schedule: "daily",
  cycle_weeks_on: "",
  cycle_weeks_off: "",
  cycle_started: "",
};

function toForm(c: Compound): Form {
  return {
    id: c.id,
    name: c.name,
    category: c.category ?? (c.kind === "supplement" ? "supplement" : "supporting"),
    dose: c.dose == null ? "" : String(c.dose),
    unit: c.unit ?? "",
    timing: c.timing ?? "",
    instructions: c.instructions ?? "",
    schedule: c.schedule,
    cycle_weeks_on: c.cycle_weeks_on == null ? "" : String(c.cycle_weeks_on),
    cycle_weeks_off: c.cycle_weeks_off == null ? "" : String(c.cycle_weeks_off),
    cycle_started: c.cycle_started ?? "",
  };
}

export function CompoundManager({
  compounds,
  takenToday,
  today,
  canEdit,
}: {
  compounds: Compound[];
  takenToday: string[];
  today: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRetire, setConfirmRetire] = useState<string | null>(null);
  const taken = new Set(takenToday);

  async function save() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/compounds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Save failed");
        return;
      }
      setEditing(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function retire(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/compounds", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Remove failed");
        return;
      }
      setConfirmRetire(null);
      setEditing(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const dueCount = compounds.filter((c) => dueOn(c, today)).length;
  const doneCount = compounds.filter((c) => dueOn(c, today) && taken.has(c.id)).length;

  return (
    <section id="supplements" className="mt-5 rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold" style={{ color: HU.ink }}>
          Protocol{" "}
          <span style={{ color: HU.faint }}>
            ({doneCount}/{dueCount} done today)
          </span>
        </p>
        {canEdit && !editing && (
          <button
            onClick={() => setEditing({ ...EMPTY })}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
            style={{ background: HU.accent }}
          >
            + Add a compound
          </button>
        )}
      </div>

      {editing && (
        <Editor
          form={editing}
          setForm={setEditing}
          busy={busy}
          error={error}
          onSave={save}
          onCancel={() => {
            setEditing(null);
            setError(null);
          }}
          onRetire={editing.id ? () => setConfirmRetire(editing.id!) : undefined}
          confirmRetire={confirmRetire === editing.id}
          onRetireConfirmed={() => editing.id && void retire(editing.id)}
          onRetireCancel={() => setConfirmRetire(null)}
        />
      )}

      {COMPOUND_CATEGORIES.map((cat) => {
        const list = compounds.filter(
          (c) => (c.category ?? (c.kind === "supplement" ? "supplement" : "supporting")) === cat.key
        );
        if (!list.length) return null;
        return (
          <div key={cat.key} className="mt-4">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: HU.sub }}>
              {cat.label} <span className="font-normal normal-case tracking-normal" style={{ color: HU.faint }}>· {cat.hint}</span>
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {list.map((c) => {
                const due = dueOn(c, today);
                const cyc = cycleStatus(c, today);
                return (
                  <div
                    key={c.id}
                    className="flex items-start gap-3 rounded-lg px-3 py-2"
                    style={{
                      border: `1px solid ${HU.hairline}`,
                      opacity: due && taken.has(c.id) ? 0.65 : 1,
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" style={{ color: HU.ink }}>
                        {c.name}
                        {canEdit && (
                          <button
                            onClick={() => {
                              setEditing(toForm(c));
                              setError(null);
                            }}
                            className="ml-2 text-[11px] underline underline-offset-2"
                            style={{ color: HU.faint }}
                          >
                            edit
                          </button>
                        )}
                      </p>
                      <p className="text-xs" style={{ color: HU.sub }}>
                        {c.dose != null && `${c.dose} ${c.unit ?? ""}`}
                        {c.timing && ` · ${c.timing}`}
                        {c.schedule === "weekdays" && " · weekdays"}
                        {c.cycle_weeks_on ? ` · ${c.cycle_weeks_on}w on / ${c.cycle_weeks_off ?? 0}w off` : ""}
                        {!due &&
                          (cyc.phase === "off"
                            ? ` · off cycle, resumes ${cyc.resumesOn}`
                            : c.schedule === "weekdays"
                              ? " · not today"
                              : "")}
                      </p>
                      {c.instructions && (
                        <p className="mt-0.5 whitespace-pre-line text-xs" style={{ color: HU.ink }}>
                          {c.instructions}
                        </p>
                      )}
                      {cyc.phase === "on" && cyc.breakInDays != null && (
                        <p className="mt-0.5 text-xs font-medium" style={{ color: "#b8763a" }}>
                          ⚠ break starts in {cyc.breakInDays} day{cyc.breakInDays === 1 ? "" : "s"}
                        </p>
                      )}
                    </div>
                    {due && <TakeButton compoundId={c.id} taken={taken.has(c.id)} />}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {compounds.length === 0 && (
        <p className="text-xs" style={{ color: HU.sub }}>
          Nothing on the protocol yet.
        </p>
      )}
      <p className="mt-3 text-xs" style={{ color: HU.faint }}>
        Voice works too: &ldquo;took bromantane and my ibutamoren&rdquo;. Personal logging tool — not
        medical advice.
      </p>
    </section>
  );
}

function Editor({
  form,
  setForm,
  busy,
  error,
  onSave,
  onCancel,
  onRetire,
  confirmRetire,
  onRetireConfirmed,
  onRetireCancel,
}: {
  form: Form;
  setForm: (f: Form) => void;
  busy: boolean;
  error: string | null;
  onSave: () => void;
  onCancel: () => void;
  onRetire?: () => void;
  confirmRetire: boolean;
  onRetireConfirmed: () => void;
  onRetireCancel: () => void;
}) {
  const field = (k: keyof Form) => ({
    value: form[k] as string,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm({ ...form, [k]: e.target.value }),
  });
  const inputCls = "w-full rounded-md border px-2 py-1.5 text-sm";
  const inputStyle = { borderColor: HU.hairline, color: HU.ink };
  return (
    <div className="mb-4 rounded-lg p-4" style={{ background: "#f7f8f9", border: `1px solid ${HU.hairline}` }}>
      <p className="mb-3 text-sm font-semibold" style={{ color: HU.ink }}>
        {form.id ? `Edit ${form.name}` : "Add a compound"}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs" style={{ color: HU.sub }}>
          Name
          <input className={inputCls} style={inputStyle} placeholder="Testosterone cypionate" {...field("name")} />
        </label>
        <label className="text-xs" style={{ color: HU.sub }}>
          Category
          <select className={inputCls} style={inputStyle} {...field("category")}>
            {COMPOUND_CATEGORIES.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs" style={{ color: HU.sub }}>
          Dose
          <div className="flex gap-2">
            <input className={inputCls} style={inputStyle} inputMode="decimal" placeholder="250" {...field("dose")} />
            <input className={inputCls} style={{ ...inputStyle, maxWidth: 90 }} placeholder="mg" {...field("unit")} />
          </div>
        </label>
        <label className="text-xs" style={{ color: HU.sub }}>
          Timing
          <input className={inputCls} style={inputStyle} placeholder="AM · with food · night" {...field("timing")} />
        </label>
        <label className="text-xs sm:col-span-2" style={{ color: HU.sub }}>
          Instructions
          <textarea
            className={inputCls}
            style={inputStyle}
            rows={2}
            placeholder="How to take it, what to watch for, when to adjust…"
            {...field("instructions")}
          />
        </label>
        <label className="text-xs" style={{ color: HU.sub }}>
          Schedule
          <select className={inputCls} style={inputStyle} {...field("schedule")}>
            <option value="daily">Every day</option>
            <option value="weekdays">Weekdays only</option>
          </select>
        </label>
        <div className="grid grid-cols-3 gap-2">
          <label className="text-xs" style={{ color: HU.sub }}>
            Weeks on
            <input className={inputCls} style={inputStyle} inputMode="numeric" {...field("cycle_weeks_on")} />
          </label>
          <label className="text-xs" style={{ color: HU.sub }}>
            Weeks off
            <input className={inputCls} style={inputStyle} inputMode="numeric" {...field("cycle_weeks_off")} />
          </label>
          <label className="text-xs" style={{ color: HU.sub }}>
            Cycle start
            <input className={inputCls} style={inputStyle} type="date" {...field("cycle_started")} />
          </label>
        </div>
      </div>
      {error && (
        <p className="mt-2 text-xs" style={{ color: "#d64848" }}>
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          onClick={onSave}
          disabled={busy || !form.name.trim()}
          className="rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
          style={{ background: HU.accent }}
        >
          {busy ? "Saving…" : form.id ? "Save changes" : "Add to protocol"}
        </button>
        <button onClick={onCancel} disabled={busy} className="px-2 text-xs" style={{ color: HU.sub }}>
          cancel
        </button>
        {onRetire &&
          (confirmRetire ? (
            <span className="ml-auto flex items-center gap-2 text-xs">
              <span style={{ color: HU.sub }}>Remove from the protocol? Intake history stays.</span>
              <button
                onClick={onRetireConfirmed}
                disabled={busy}
                className="rounded-md px-2 py-1 text-xs font-medium text-white"
                style={{ background: "#d64848" }}
              >
                Yes, remove
              </button>
              <button onClick={onRetireCancel} className="text-xs" style={{ color: HU.sub }}>
                no
              </button>
            </span>
          ) : (
            <button onClick={onRetire} disabled={busy} className="ml-auto text-xs underline underline-offset-2" style={{ color: "#d64848" }}>
              Remove from protocol
            </button>
          ))}
      </div>
    </div>
  );
}
