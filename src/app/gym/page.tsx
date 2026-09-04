import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { getShellData } from "@/lib/shell-data";
import { HU } from "@/lib/palette";
import { GymDayPicker, ExerciseCard, GymImport, CompleteDayButton } from "@/components/gym-ui";
import { SmolovStart } from "@/components/smolov-panel";
import { todayET } from "@/lib/supplements";
import {
  lastSessionSets,
  overloadHint,
  smolovState,
  weekdayOf,
  type GymDay,
  type GymExercise,
  type GymSet,
  type SmolovSettings,
} from "@/lib/gym";

export const dynamic = "force-dynamic";
export const metadata = { title: "Gym — LifeOS" };

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const GROUP_ORDER = ["chest", "back", "legs", "shoulders", "biceps", "triceps", "abs"];

// While Smolov runs, accessory work comes from the owner's own split, pared down.
const SMOLOV_ACCESSORIES: Record<number, { groups?: string[]; names?: string[] }> = {
  1: { names: ["DB Hammer Curl"] }, // Mon: bench + light curls
  2: { groups: ["back", "biceps", "abs"] }, // Tue: accessory day
  3: { names: ["Side/Rear Delt Pec Deck Fly"] }, // Wed: bench + rear delts
  4: { groups: ["legs", "abs"] }, // Thu: legs, light-moderate
  5: { names: ["Seated Row"] }, // Fri: bench + light row
};

function mondayOf(dateISO: string): string {
  const d = new Date(dateISO + "T12:00:00");
  const shift = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
  d.setDate(d.getDate() - shift);
  return d.toISOString().slice(0, 10);
}

export default async function GymPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const today = todayET();
  const monday = mondayOf(today);
  const historyStart = new Date(new Date(today + "T12:00:00").getTime() - 120 * 86400000)
    .toISOString()
    .slice(0, 10);

  const [{ data: days }, { data: exercises }, { data: sets }, { data: sessions }, { data: smolovRow }, shell] =
    await Promise.all([
      supabase
        .from("gym_days")
        .select("id, name, default_weekday, position")
        .eq("active", true)
        .order("position"),
      supabase
        .from("gym_exercises")
        .select(
          "id, day_id, name, muscle_group, target_sets, rep_low, rep_high, notes, position, equipment, increment_lb, current_weight"
        )
        .eq("active", true)
        .order("position"),
      supabase
        .from("gym_sets")
        .select("exercise_id, date, set_number, weight, reps")
        .gte("date", historyStart)
        .order("date")
        .order("set_number"),
      supabase
        .from("gym_sessions")
        .select("date, day_id")
        .gte("date", monday)
        .order("date"),
      supabase.from("user_settings").select("value").eq("key", "smolov").maybeSingle(),
      getShellData(supabase),
    ]);
  const { data: ouraToday } = await supabase
    .from("oura_daily")
    .select("readiness")
    .eq("date", today)
    .maybeSingle();
  const readiness = ouraToday?.readiness != null ? Number(ouraToday.readiness) : null;

  const smolov = (smolovRow?.value ?? null) as SmolovSettings | null;

  const dayList = (days ?? []) as GymDay[];
  const exerciseList = (exercises ?? []) as GymExercise[];
  const setList = ((sets ?? []) as GymSet[]).map((s) => ({ ...s, weight: Number(s.weight) }));
  const sessionList = sessions ?? [];
  const smolovNow = smolov ? smolovState(smolov, today, setList) : null;

  // The Smolov pseudo-day lives in gym_days for set logging but isn't pickable.
  const splitDays = dayList.filter((d) => d.id !== smolov?.day_id);
  const smolovTodaySets = smolov
    ? setList
        .filter((s) => s.exercise_id === smolov.exercise_id && s.date === today)
        .sort((a, b) => a.set_number - b.set_number)
    : [];
  const smolovSessionsDone = smolov
    ? new Set(
        setList
          .filter((s) => s.exercise_id === smolov.exercise_id && s.date >= smolov.start)
          .map((s) => s.date)
      ).size
    : 0;

  // Today's day: explicit session pick wins; otherwise the weekday default.
  const todaySession = sessionList.find((s) => s.date === today);
  const scheduled = splitDays.find((d) => d.default_weekday === weekdayOf(today)) ?? null;
  const selectedDay =
    (todaySession && splitDays.find((d) => d.id === todaySession.day_id)) ?? scheduled ?? null;

  const dayExercises = selectedDay
    ? exerciseList.filter((e) => e.day_id === selectedDay.id)
    : [];
  const todaySets = setList.filter((s) => s.date === today);

  // Sets still unlogged today across the selected day (drives the day-done button)
  const dayTargetSets = dayExercises.reduce((s, e) => s + e.target_sets, 0);
  const dayDoneSets = todaySets.filter((s) => dayExercises.some((e) => e.id === s.exercise_id)).length;

  // Group a day's exercises by muscle for separated sections
  const groupExercises = (list: GymExercise[]) => {
    const known = GROUP_ORDER.map((g) => ({
      group: g,
      list: list.filter((e) => (e.muscle_group ?? "").toLowerCase() === g),
    })).filter((x) => x.list.length > 0);
    const other = list.filter(
      (e) => !GROUP_ORDER.includes((e.muscle_group ?? "").toLowerCase())
    );
    return other.length ? [...known, { group: "other", list: other }] : known;
  };

  // Smolov accessory list for today, pulled from the split (A/B duplicates collapse by name)
  const accessorySpec = smolov ? SMOLOV_ACCESSORIES[weekdayOf(today)] : undefined;
  const accessoryExercises = (() => {
    if (!accessorySpec) return [];
    const seen = new Set<string>();
    return exerciseList.filter((e) => {
      if (e.day_id === smolov?.day_id) return false;
      const g = (e.muscle_group ?? "").toLowerCase();
      const match = accessorySpec.names?.includes(e.name) || accessorySpec.groups?.includes(g);
      if (!match || seen.has(e.name)) return false;
      seen.add(e.name);
      return true;
    });
  })();

  // Week strip: which split days got done (or are scheduled) Mon–Sun.
  const exerciseDay = new Map(exerciseList.map((e) => [e.id, e.day_id]));
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday + "T12:00:00");
    d.setDate(d.getDate() + i);
    const iso = d.toISOString().slice(0, 10);
    const session = sessionList.find((s) => s.date === iso);
    const liftedDayIds = new Set(
      setList.filter((s) => s.date === iso).map((s) => exerciseDay.get(s.exercise_id))
    );
    const sessionDay = session ? dayList.find((x) => x.id === session.day_id) : null;
    const liftedDay = dayList.find((x) => liftedDayIds.has(x.id));
    const plannedDay = dayList.find((x) => x.default_weekday === d.getDay());
    return {
      iso,
      label: WEEKDAY_SHORT[d.getDay()],
      isToday: iso === today,
      isPast: iso < today,
      name: (liftedDay ?? sessionDay ?? plannedDay)?.name ?? "Rest",
      done: liftedDayIds.size > 0,
      planned: !liftedDay && !!(sessionDay ?? plannedDay),
    };
  });

  const doneThisWeek = weekDays.filter((w) => w.done).length;

  return (
    <AppShell active="gym" chatMessages={shell.chatMessages} notifications={shell.notifications} smolovActive={shell.smolovActive} demoMode={shell.demoMode} role={shell.role}>
      <div className="mx-auto w-full max-w-5xl" style={{ color: HU.ink }}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-4xl font-medium tracking-tight">Gym</h1>
            <p className="mt-2 text-xs font-semibold">
              Your split, your numbers — check off sets and beat last session
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!smolov && dayList.length > 0 && <SmolovStart />}
            {dayList.length > 0 && <GymImport hasRoutine />}
          </div>
        </div>

        {readiness != null && readiness < 70 && (
          <div
            className="mt-4 rounded-xl border px-4 py-3 text-sm"
            style={{ borderColor: "#e5b567", background: "#fdf6e8", color: "#7a5b1e" }}
          >
            ⚠ Readiness {readiness} this morning — recovery is behind. Keep today light, or make
            it the rest day and shift the week.
          </div>
        )}

        {smolov && smolovNow ? (
          <>
            <Link
              href="/smolov"
              className="mt-5 block rounded-2xl p-5 text-white transition-opacity hover:opacity-95"
              style={{ background: "radial-gradient(120% 160% at 85% 110%, #1c3a5e 0%, #14283f 45%, #0c1826 100%)" }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold tracking-wide">
                  ⚡ SMOLOV JR — INCLINE BENCH{" "}
                  <span className="font-normal text-white/70">
                    · week {smolovNow.week}/3 · {smolovSessionsDone}/12 sessions
                  </span>
                </p>
                <span className="text-xs font-semibold text-white/80">Open Smolov tab →</span>
              </div>
              <p className="mt-1 text-sm text-white/85">
                {smolovNow.session && smolovNow.weight != null
                  ? `Today: ${smolovNow.session.sets} × ${smolovNow.session.reps} @ ${smolovNow.weight} lb — ${smolovTodaySets.length}/${smolovNow.session.sets} sets logged`
                  : "No bench today — accessories below."}
              </p>
            </Link>

            {/* Accessories for today, straight from the split */}
            {accessoryExercises.length > 0 && (
              <section className="mt-5">
                <p className="mb-2 text-sm font-semibold">Today&apos;s accessories</p>
                {groupExercises(accessoryExercises).map(({ group, list }) => (
                  <div key={group} className="mb-4">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: HU.faint }}>
                      {group}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {list.map((ex) => {
                        const last = lastSessionSets(setList, ex.id, today);
                        return (
                          <ExerciseCard
                            key={ex.id}
                            exercise={ex}
                            todaySets={todaySets
                              .filter((s) => s.exercise_id === ex.id)
                              .sort((a, b) => a.set_number - b.set_number)}
                            lastSets={last}
                            hint={overloadHint(last, ex)}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
                <p className="text-xs" style={{ color: HU.faint }}>
                  Accessory rule while on the program: stop 2–3 reps shy of failure. The bench is
                  the workout.
                </p>
              </section>
            )}

            <p className="mt-5 text-xs" style={{ color: HU.faint }}>
              🔒 The week is fixed by the program — no day swapping until the cycle ends. Exit
              Smolov mode to get your split back.
            </p>
          </>
        ) : dayList.length === 0 ? (
          <div className="mt-5">
            <GymImport hasRoutine={false} />
          </div>
        ) : (
          <>
            {/* ---------- WEEK STRIP ---------- */}
            <section className="mt-5 rounded-xl p-4" style={{ border: `1px solid ${HU.hairline}` }}>
              <div className="mb-2 flex items-baseline justify-between">
                <p className="text-sm font-semibold">This week</p>
                <p className="text-xs" style={{ color: HU.faint }}>
                  {doneThisWeek}/6 sessions
                </p>
              </div>
              <div className="grid grid-cols-7 gap-1.5 text-center">
                {weekDays.map((w) => (
                  <div
                    key={w.iso}
                    className="rounded-lg px-1 py-2"
                    style={{
                      border: `1px solid ${w.isToday ? HU.ink : HU.hairline}`,
                      background: w.done ? "#e7f5ee" : "transparent",
                      opacity: w.isPast && !w.done && w.name !== "Rest" ? 0.55 : 1,
                    }}
                  >
                    <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: HU.faint }}>
                      {w.label}
                    </p>
                    <p
                      className="mt-0.5 truncate text-[11px] font-medium"
                      style={{ color: w.done ? HU.optimal : w.name === "Rest" ? HU.faint : HU.ink }}
                      title={w.name}
                    >
                      {w.done ? "✓ " : w.isPast && w.name !== "Rest" ? "· " : ""}
                      {w.name}
                    </p>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs" style={{ color: HU.faint }}>
                Missed one? Just pick that day below — the split moves with you.
              </p>
            </section>

            {/* ---------- TODAY ---------- */}
            <section className="mt-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">
                  Today{" "}
                  <span style={{ color: HU.faint }}>
                    · {selectedDay ? selectedDay.name : "pick a day"}
                  </span>
                </p>
                {selectedDay && dayExercises.length > 0 && (
                  <CompleteDayButton dayId={selectedDay.id} remaining={dayTargetSets - dayDoneSets} />
                )}
              </div>
              <GymDayPicker
                days={splitDays}
                selectedId={selectedDay?.id ?? null}
                scheduledId={scheduled?.id ?? null}
              />
            </section>

            {selectedDay && (
              <section className="mt-4">
                {groupExercises(dayExercises).map(({ group, list }) => (
                  <div key={group} className="mb-4">
                    <p
                      className="mb-2 border-b pb-1 text-[11px] font-semibold uppercase tracking-wider"
                      style={{ color: HU.faint, borderColor: HU.hairline }}
                    >
                      {group}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {list.map((ex) => {
                        const last = lastSessionSets(setList, ex.id, today);
                        return (
                          <ExerciseCard
                            key={ex.id}
                            exercise={ex}
                            todaySets={todaySets
                              .filter((s) => s.exercise_id === ex.id)
                              .sort((a, b) => a.set_number - b.set_number)}
                            lastSets={last}
                            hint={overloadHint(last, ex)}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
                {dayExercises.length === 0 && (
                  <p className="text-sm" style={{ color: HU.sub }}>
                    No exercises on this day yet — re-import your notes with this day included.
                  </p>
                )}
              </section>
            )}

            <p className="mt-5 text-xs" style={{ color: HU.faint }}>
              Voice works mid-lift: &ldquo;bench 185 for 8&rdquo; checks off the next set. Weights
              in lb; 0 lb = bodyweight.
            </p>
          </>
        )}
      </div>
    </AppShell>
  );
}
