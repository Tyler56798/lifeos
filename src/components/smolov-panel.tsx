"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { HU } from "@/lib/palette";
import { smolovPlan, type GymSet, type SmolovState } from "@/lib/gym";

// The Smolov-mode week, built from the owner's own exercises: incline bench 4×,
// everything else pared down to what recovery allows.
const SMOLOV_WEEK = [
  { day: "Mon", what: "SMOLOV 6×6 @ 70% + DB hammer curls (light)", bench: true },
  { day: "Tue", what: "Pull-ups · seated row · rear-delt pec deck · curls · rope crunches — all 2-3 reps shy", bench: false },
  { day: "Wed", what: "SMOLOV 7×5 @ 75% + rear-delt pec deck (light)", bench: true },
  { day: "Thu", what: "Smith squat · ham curl · leg ext · calf raise (light-mod) + decline sit-ups", bench: false },
  { day: "Fri", what: "SMOLOV 8×4 @ 80% + seated row (light)", bench: true },
  { day: "Sat", what: "SMOLOV 10×3 @ 85% — hardest day, nothing else", bench: true },
  { day: "Sun", what: "Full rest", bench: false },
];

export function SmolovStart() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [oneRm, setOneRm] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    try {
      const res = await fetch("/api/gym/smolov", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", one_rm: Number(oneRm) }),
      });
      const data = await res.json();
      if (data.error) setNote(data.error);
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg border px-3.5 py-2 text-xs font-semibold"
        style={{ borderColor: HU.normal, color: HU.normal }}
      >
        ⚡ Start Smolov Jr (bench)
      </button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl p-3" style={{ border: `1px solid ${HU.hairline}` }}>
      <span className="text-xs font-medium" style={{ color: HU.ink }}>
        Incline bench 1RM:
      </span>
      <input
        inputMode="decimal"
        value={oneRm}
        onChange={(e) => setOneRm(e.target.value)}
        placeholder="185?"
        className="w-20 rounded-md border px-2 py-1 text-sm tabular-nums"
        style={{ borderColor: HU.hairline }}
      />
      <button
        onClick={start}
        disabled={busy || !Number(oneRm)}
        className="rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
        style={{ background: HU.normal }}
      >
        {busy ? "Setting up…" : "Start — this week becomes week 1"}
      </button>
      <button onClick={() => setOpen(false)} className="text-xs" style={{ color: HU.faint }}>
        Cancel
      </button>
      {note && (
        <span className="text-xs" style={{ color: HU.out }}>
          {note}
        </span>
      )}
      <p className="w-full text-[11px]" style={{ color: HU.faint }}>
        Use a real, recent 1RM — estimating high makes week 3 impossible. If unsure, test it this
        week or use a conservative number.
      </p>
    </div>
  );
}

// Flips only the +400 kcal food surplus on/off; the program itself keeps running.
export function SmolovSurplusToggle({ on }: { on: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      onClick={async () => {
        setBusy(true);
        try {
          const res = await fetch("/api/gym/smolov", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "surplus", on: !on }),
          });
          if (res.ok) router.refresh();
        } finally {
          setBusy(false);
        }
      }}
      disabled={busy}
      className="underline underline-offset-2 disabled:opacity-40"
    >
      {busy ? "…" : on ? "turn surplus off" : "turn surplus on"}
    </button>
  );
}

export function SmolovPanel({
  state,
  oneRm,
  start,
  exerciseId,
  todaySets,
  sessionsDone,
  surplusOn,
}: {
  state: SmolovState;
  oneRm: number;
  start: string;
  exerciseId: string;
  todaySets: GymSet[];
  sessionsDone: number;
  surplusOn: boolean;
}) {
  const router = useRouter();
  const [busySet, setBusySet] = useState<number | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [repDrafts, setRepDrafts] = useState<Record<number, string>>({});
  const [weightDrafts, setWeightDrafts] = useState<Record<number, string>>({});

  const logged = new Map(todaySets.map((s) => [s.set_number, s]));

  async function check(n: number) {
    const weight = Number(weightDrafts[n] ?? state.weight);
    const reps = Number(repDrafts[n] ?? state.session?.reps);
    if (!Number.isFinite(weight) || !Number.isInteger(reps) || reps < 1) return;
    setBusySet(n);
    try {
      const res = await fetch("/api/gym/set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exercise_id: exerciseId, set_number: n, weight, reps }),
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
        body: JSON.stringify({ exercise_id: exerciseId, set_number: n, undo: true }),
      });
      if (res.ok) router.refresh();
    } finally {
      setBusySet(null);
    }
  }

  async function exit() {
    if (!confirm("Exit Smolov mode and go back to the normal split?")) return;
    await fetch("/api/gym/smolov", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "stop" }),
    });
    router.refresh();
  }

  const plan = smolovPlan(oneRm, state.bumps);
  const pct = (r: number) => `${Math.round(r * 100)}%`;

  return (
    <section
      className="rounded-2xl p-5 text-white"
      style={{ background: "radial-gradient(120% 160% at 85% 110%, #1c3a5e 0%, #14283f 45%, #0c1826 100%)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold tracking-wide">
          ⚡ SMOLOV JR — INCLINE BENCH{" "}
          <span className="font-normal text-white/70">
            · {state.phase === "pending"
              ? `starts ${start}`
              : state.phase === "test"
                ? "TEST WEEK"
                : state.phase === "done"
                  ? "complete"
                  : `week ${state.week}/3`}{" "}
            · 1RM {oneRm} lb · {sessionsDone}/12 sessions
          </span>
        </p>
        <button onClick={exit} className="text-xs text-white/60 hover:text-white">
          Exit mode ✕
        </button>
      </div>

      {state.phase === "running" && (
        <p className="mt-1 text-xs text-white/60">
          Diet: +400 kcal surplus is {surplusOn ? "ON" : "OFF"} ·{" "}
          <span className="text-white/80">
            <SmolovSurplusToggle on={surplusOn} />
          </span>
        </p>
      )}

      {state.phase === "running" && state.session && state.weight != null ? (
        <div className="mt-3 rounded-xl p-4" style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.15)" }}>
          <p className="text-sm font-semibold">
            Today: {state.session.sets} × {state.session.reps} @ {state.weight} lb{" "}
            <span className="text-white/60">
              ({Math.round(state.session.pct * 100)}%{state.week > 1 ? ` + ${state.week === 2 ? 5 : 10} lb` : ""})
            </span>
          </p>
          <p className="mt-1 text-xs text-white/60">
            Rest 3–5 min between sets. Log your ACTUAL reps — next week&apos;s jump is earned from
            them: 100% of prescribed reps → +10 lb, 90%+ → +5, 75%+ → +2.5, below → repeat.
          </p>
          {state.week >= 2 && (
            <p className="mt-1 text-xs font-medium" style={{ color: "#8fdcb8" }}>
              Week {state.week} is running +{state.bumps.byWeek[state.week - 1]} lb — you hit{" "}
              {pct(state.bumps.ratios[state.week - 2])} of week {state.week - 1}&apos;s prescribed
              reps.
            </p>
          )}
          {todaySets.length < state.session.sets && (
            <button
              onClick={async () => {
                setBusySet(0);
                try {
                  const res = await fetch("/api/gym/complete-day", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      exercise_id: exerciseId,
                      sets: state.session!.sets,
                      reps: state.session!.reps,
                      weight: state.weight,
                    }),
                  });
                  if (res.ok) router.refresh();
                } finally {
                  setBusySet(null);
                }
              }}
              disabled={busySet !== null}
              className="mt-2 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
              style={{ background: "#189a5c" }}
            >
              ✓ Did all {state.session.sets} sets — mark session done
            </button>
          )}
          <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {Array.from({ length: state.session.sets }, (_, i) => i + 1).map((n) => {
              const l = logged.get(n);
              return (
                <div key={n} className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm" style={{ background: "rgba(255,255,255,0.05)" }}>
                  <span className="w-10 shrink-0 text-xs text-white/50">Set {n}</span>
                  {l ? (
                    <>
                      <span className="font-medium">✓ {Number(l.weight)} × {l.reps}</span>
                      <button
                        onClick={() => undo(n)}
                        disabled={busySet === n}
                        className="ml-auto text-xs text-white/50 hover:text-white disabled:opacity-40"
                      >
                        ↺
                      </button>
                    </>
                  ) : (
                    <>
                      <input
                        inputMode="decimal"
                        value={weightDrafts[n] ?? String(state.weight)}
                        onChange={(e) => setWeightDrafts((p) => ({ ...p, [n]: e.target.value }))}
                        className="w-16 rounded border-0 bg-white/10 px-1.5 py-0.5 text-sm tabular-nums text-white"
                      />
                      <span className="text-white/50">×</span>
                      <input
                        inputMode="numeric"
                        value={repDrafts[n] ?? String(state.session!.reps)}
                        onChange={(e) => setRepDrafts((p) => ({ ...p, [n]: e.target.value }))}
                        className="w-12 rounded border-0 bg-white/10 px-1.5 py-0.5 text-sm tabular-nums text-white"
                      />
                      <button
                        onClick={() => check(n)}
                        disabled={busySet === n}
                        className="ml-auto rounded px-2 py-0.5 text-xs font-semibold disabled:opacity-40"
                        style={{ background: "#ee5f33" }}
                      >
                        ✓
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : state.phase === "running" ? (
        <p className="mt-3 text-sm text-white/80">
          No bench today.{" "}
          {new Date().getDay() === 2
            ? "Accessory day: back + biceps + abs, light-moderate — stop 2-3 reps shy of failure."
            : new Date().getDay() === 4
              ? "Accessory day: legs + abs, light-moderate — nothing that wrecks Saturday's 10×3."
              : "Rest day. Eat, hydrate, sleep 8+."}
        </p>
      ) : state.phase === "pending" ? (
        <p className="mt-3 text-sm text-white/80">
          Starts Monday {start}. Until then: normal training but taper pressing volume, and don't
          test maxes late in the week.
        </p>
      ) : (
        <p className="mt-3 text-sm text-white/80">
          Cycle done. Rest 3–4 full days, then work up to a new 1RM: bar → 50% × 5 → 70% × 3 →
          85% × 1 → 95% × 1 → new max attempts in 5 lb jumps. Expect +10–25 lb, then exit mode
          and fold the new number into your split.
        </p>
      )}

      {/* The flipped week */}
      <div className="mt-3 grid grid-cols-1 gap-1 text-xs sm:grid-cols-7">
        {SMOLOV_WEEK.map((d) => (
          <div key={d.day} className="rounded-lg px-2 py-1.5" style={{ background: d.bench ? "rgba(238,95,51,0.22)" : "rgba(255,255,255,0.05)" }}>
            <span className="font-bold">{d.day}</span>{" "}
            <span className="text-white/75">{d.what}</span>
          </div>
        ))}
      </div>

      <button onClick={() => setBriefOpen(!briefOpen)} className="mt-3 text-xs font-semibold text-white/80 hover:text-white">
        {briefOpen ? "▾ Hide the brief" : "▸ The brief — program, accessories, diet"}
      </button>
      {briefOpen && (
        <div className="mt-2 space-y-3 text-[13px] leading-relaxed text-white/85">
          <p>
            <strong>The program.</strong> Smolov Jr is a 3-week bench overreach: 4 sessions/week
            (Mon 6×6 @ 70%, Wed 7×5 @ 75%, Fri 8×4 @ 80%, Sat 10×3 @ 85%), then weeks 2 and 3
            repeat the whole scheme +5 lb and +10 lb. That's ~200 heavy reps/week vs the ~30–40
            you bench now — the point is forced adaptation. After week 3: 3–4 full rest days,
            then test. Typical bench gain is 10–25 lb.
          </p>
          <div>
            <p className="font-semibold text-white">Loads for your cycle (weeks 2–3 adjust to your logged reps):</p>
            {plan.map((w) => (
              <p key={w.week} className="text-white/75">
                Week {w.week}
                {w.week > 1 ? ` (+${w.bump} lb earned so far)` : ""}:{" "}
                {w.sessions.map((s) => `${s.sets}×${s.reps}@${s.weight}`).join(" · ")}
              </p>
            ))}
          </div>
          <p>
            <strong>What flips in your split.</strong> Your six-day split pauses; the cycle runs
            on your incline barbell bench. <strong>Cut for the month:</strong> DB flat bench,
            cable chest fly, shoulder press, lat raises, and all three triceps moves (JM press,
            katana extensions, cross cable) — pressing 4×/week already trains all of that, and
            extra work just digs the recovery hole. <strong>Kept, from your own routine:</strong>{" "}
            biceps as-is (cable face-away, hammer, spider curls — no interference), back on
            Tuesday (pull-ups, seated row, barbell rows optional-light) plus rear-delt pec deck
            for shoulder health, legs once on Thursday (smith squat, ham curl, leg extensions,
            calf raise at ~70% effort so Saturday's 10×3 survives), abs whenever (decline
            sit-ups, rope crunches).
          </p>
          <p>
            <strong>Diet.</strong> Never run this in a deficit. Go +300–500 kcal over maintenance
            — your Food targets are bumped to ~3,200 kcal while this mode is on. Protein at your
            usual 1 g/lb (~160 g) or a touch more. Carbs do the heavy lifting for 10×3 day —
            don't be shy. Hydration matters double (your water goal still applies), and 8+ hours
            of sleep is part of the program, not a suggestion. If a session's last sets start
            failing, eat and sleep more before you blame the program.
          </p>
          <p className="text-white/60">
            Skip a session? Shift the week — do it next day and push the rest back. Don't stack
            two bench days back-to-back-to-back. Sharp shoulder/pec pain (not fatigue) = stop the
            cycle; a tweak now costs a month.
          </p>
        </div>
      )}
    </section>
  );
}
