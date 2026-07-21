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
