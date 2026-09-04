// Schedule/cycle logic for compounds & supplements.

export type CompoundCategory = "anabolic" | "supporting" | "supplement" | "focus";

export const COMPOUND_CATEGORIES: { key: CompoundCategory; label: string; hint: string }[] = [
  { key: "anabolic", label: "Anabolic compounds", hint: "the cycle itself" },
  { key: "supporting", label: "Supporting compounds", hint: "ancillaries, organ support, PCT" },
  { key: "supplement", label: "Supplements", hint: "vitamins, minerals, creatine, etc." },
  { key: "focus", label: "Focus & cognition", hint: "modafinil, bromantane" },
];

export type Compound = {
  id: string;
  name: string;
  kind: "compound" | "supplement";
  category?: CompoundCategory;
  instructions?: string | null;
  dose: number | null;
  unit: string | null;
  timing: string | null;
  schedule: "daily" | "weekdays";
  cycle_weeks_on: number | null;
  cycle_weeks_off: number | null;
  cycle_started: string | null;
  notes: string | null;
  active: boolean;
};

export type CycleStatus =
  | { phase: "on"; breakInDays: number | null }
  | { phase: "off"; resumesOn: string }
  | { phase: "none" };

export function todayET(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

export function isWeekdayET(dateStr: string): boolean {
  const day = new Date(dateStr + "T12:00:00").getDay();
  return day >= 1 && day <= 5;
}

export function cycleStatus(c: Compound, dateStr: string): CycleStatus {
  if (!c.cycle_weeks_on || !c.cycle_started) return { phase: "none" };
  const onDays = c.cycle_weeks_on * 7;
  const offDays = (c.cycle_weeks_off ?? 0) * 7;
  const cycleLen = onDays + offDays;
  const daysSince = Math.floor(
    (new Date(dateStr + "T12:00:00").getTime() - new Date(c.cycle_started + "T12:00:00").getTime()) /
      86400000
  );
  if (daysSince < 0) return { phase: "none" };
  const pos = daysSince % cycleLen;
  if (pos < onDays) {
    const daysLeft = onDays - pos;
    return { phase: "on", breakInDays: daysLeft <= 7 ? daysLeft : null };
  }
  const resumeDate = new Date(
    new Date(dateStr + "T12:00:00").getTime() + (cycleLen - pos) * 86400000
  )
    .toISOString()
    .slice(0, 10);
  return { phase: "off", resumesOn: resumeDate };
}

// Is this compound due on the given date?
export function dueOn(c: Compound, dateStr: string): boolean {
  if (!c.active) return false;
  if (c.schedule === "weekdays" && !isWeekdayET(dateStr)) return false;
  const cyc = cycleStatus(c, dateStr);
  if (cyc.phase === "off") return false;
  return true;
}
