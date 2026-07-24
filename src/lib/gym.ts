// Gym domain: split days, exercises, set logs, progressive-overload hints.

export type GymDay = {
  id: string;
  name: string;
  default_weekday: number | null; // 0=Sun .. 6=Sat
  position: number;
};

export type GymExercise = {
  id: string;
  day_id: string;
  name: string;
  muscle_group: string | null;
  target_sets: number;
  rep_low: number | null;
  rep_high: number | null;
  notes: string | null;
  position: number;
  equipment: string | null;
  increment_lb: number; // dumbbell 5 / cable 0.5 / barbell bench 2.5
  current_weight: number | null; // working weight the +/- steppers adjust
};

export type GymSet = {
  exercise_id: string;
  date: string;
  set_number: number;
  weight: number;
  reps: number;
};

export function weekdayOf(dateISO: string): number {
  return new Date(dateISO + "T12:00:00").getDay();
}

/** Sets from the most recent date before `today`, per exercise. */
export function lastSessionSets(all: GymSet[], exerciseId: string, today: string): GymSet[] {
  const prior = all.filter((s) => s.exercise_id === exerciseId && s.date < today);
  if (!prior.length) return [];
  const lastDate = prior.reduce((m, s) => (s.date > m ? s.date : m), prior[0].date);
  return prior
    .filter((s) => s.date === lastDate)
    .sort((a, b) => a.set_number - b.set_number);
}

export type OverloadHint = {
  kind: "start" | "add" | "beat";
  text: string;
  suggestedWeight: number | null;
};

/**
 * Double progression: work up within the rep range at a weight; once every set
 * hits the top of the range, add load and start again at the bottom.
 */
export function overloadHint(last: GymSet[], ex: GymExercise): OverloadHint {
  if (!last.length) {
    return { kind: "start", text: "First session — pick a starting weight", suggestedWeight: null };
  }
  const topWeight = Math.max(...last.map((s) => s.weight));
  const summary = last.map((s) => `${s.weight % 1 ? s.weight : Math.round(s.weight)}×${s.reps}`).join(", ");
  const repHigh = ex.rep_high;
  const enoughSets = last.length >= ex.target_sets;
  const allAtTop = repHigh != null && last.every((s) => s.reps >= repHigh);
  if (enoughSets && allAtTop) {
    const bump = topWeight >= 100 ? 10 : 5;
    return {
      kind: "add",
      text: `Add weight — all sets hit ${repHigh}+ last time (${summary}). Try ${topWeight + bump}`,
      suggestedWeight: topWeight + bump,
    };
  }
  return {
    kind: "beat",
    text: `Beat last time: ${summary}`,
    suggestedWeight: topWeight,
  };
}

// ---------- Smolov Jr (bench) ----------
// 3 weeks, 4 sessions/week. Weeks 2 and 3 add flat pounds on top of the week-1
// percentages. Week 4 = rest a few days, then test the new 1RM.

export type SmolovSettings = {
  one_rm: number;
  start: string;
  exercise_id: string;
  day_id: string;
  surplus_off?: boolean; // owner manually disabled the +400 kcal food surplus
};

/**
 * The +400 kcal food surplus: applies only while the cycle is actually
 * running, and can be switched off mid-program without exiting Smolov mode.
 */
export function smolovSurplusActive(settings: SmolovSettings | null, dateISO: string): boolean {
  return !!settings && !settings.surplus_off && smolovState(settings, dateISO).phase === "running";
}

export const SMOLOV_SESSIONS = [
  { weekday: 1, label: "Monday", sets: 6, reps: 6, pct: 0.7 },
  { weekday: 3, label: "Wednesday", sets: 7, reps: 5, pct: 0.75 },
  { weekday: 5, label: "Friday", sets: 8, reps: 4, pct: 0.8 },
  { weekday: 6, label: "Saturday", sets: 10, reps: 3, pct: 0.85 },
] as const;

export function roundToStep(x: number, step: number): number {
  return Math.round(x / step) * step;
}

// Prescribed reps in a full Smolov week: 6×6 + 7×5 + 8×4 + 10×3 = 133
export const SMOLOV_WEEK_REPS = SMOLOV_SESSIONS.reduce((s, x) => s + x.sets * x.reps, 0);

export function smolovWeekRange(start: string, week: number): { from: string; to: string } {
  const d0 = new Date(start + "T12:00:00");
  d0.setDate(d0.getDate() + (week - 1) * 7);
  const d1 = new Date(d0);
  d1.setDate(d1.getDate() + 6);
  return { from: d0.toISOString().slice(0, 10), to: d1.toISOString().slice(0, 10) };
}

function weekActualReps(sets: GymSet[], s: SmolovSettings, week: number): number {
  const { from, to } = smolovWeekRange(s.start, week);
  return sets
    .filter((x) => x.exercise_id === s.exercise_id && x.date >= from && x.date <= to)
    .reduce((sum, x) => sum + x.reps, 0);
}

// The weekly jump is earned, not fixed: full prescribed reps → +10 lb, most of
// them → +5, a rough week → +2.5, a bad one → repeat the weights.
function bumpFromRatio(r: number): number {
  if (r >= 1) return 10;
  if (r >= 0.9) return 5;
  if (r >= 0.75) return 2.5;
  return 0;
}

export type SmolovBumps = {
  byWeek: [number, number, number]; // cumulative lb added in weeks 1..3
  ratios: [number, number]; // week-1 and week-2 completion vs prescribed
};

export function smolovBumps(sets: GymSet[], s: SmolovSettings): SmolovBumps {
  const r1 = weekActualReps(sets, s, 1) / SMOLOV_WEEK_REPS;
  const r2 = weekActualReps(sets, s, 2) / SMOLOV_WEEK_REPS;
  const b2 = bumpFromRatio(r1);
  return { byWeek: [0, b2, b2 + bumpFromRatio(r2)], ratios: [r1, r2] };
}

export type SmolovState = {
  phase: "pending" | "running" | "test" | "done";
  week: number; // 1-based
  session: (typeof SMOLOV_SESSIONS)[number] | null; // today's bench session, if any
  weight: number | null; // prescribed load for today, rounded to 2.5
  bumps: SmolovBumps;
};

export function smolovState(settings: SmolovSettings, dateISO: string, sets: GymSet[] = []): SmolovState {
  const dayDiff = Math.floor(
    (new Date(dateISO + "T12:00:00").getTime() - new Date(settings.start + "T12:00:00").getTime()) /
      86400000
  );
  const week = Math.floor(dayDiff / 7) + 1;
  const phase = dayDiff < 0 ? "pending" : week <= 3 ? "running" : week === 4 ? "test" : "done";
  const session =
    phase === "running" ? SMOLOV_SESSIONS.find((s) => s.weekday === weekdayOf(dateISO)) ?? null : null;
  const bumps = smolovBumps(sets, settings);
  const weight = session
    ? roundToStep(settings.one_rm * session.pct + bumps.byWeek[week - 1], 2.5)
    : null;
  return { phase, week: Math.max(1, week), session, weight, bumps };
}

/** Full 12-session table: week × session → weight at the earned bumps. */
export function smolovPlan(oneRm: number, bumps: SmolovBumps) {
  return [1, 2, 3].map((week) => ({
    week,
    bump: bumps.byWeek[week - 1],
    sessions: SMOLOV_SESSIONS.map((s) => ({
      ...s,
      weight: roundToStep(oneRm * s.pct + bumps.byWeek[week - 1], 2.5),
    })),
  }));
}
