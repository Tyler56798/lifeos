import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { getShellData } from "@/lib/shell-data";
import { HU } from "@/lib/palette";
import { GymDayPicker, ExerciseCard, GymImport } from "@/components/gym-ui";
import { SmolovPanel, SmolovStart } from "@/components/smolov-panel";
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

  const smolov = (smolovRow?.value ?? null) as SmolovSettings | null;
  const smolovNow = smolov ? smolovState(smolov, today) : null;

  const dayList = (days ?? []) as GymDay[];
  const exerciseList = (exercises ?? []) as GymExercise[];
  const setList = ((sets ?? []) as GymSet[]).map((s) => ({ ...s, weight: Number(s.weight) }));
  const sessionList = sessions ?? [];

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
    <AppShell active="gym" chatMessages={shell.chatMessages} notifications={shell.notifications}>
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

        {smolov && smolovNow && (
          <div className="mt-5">
            <SmolovPanel
              state={smolovNow}
              oneRm={smolov.one_rm}
              start={smolov.start}
              exerciseId={smolov.exercise_id}
              todaySets={smolovTodaySets}
              sessionsDone={smolovSessionsDone}
            />
          </div>
        )}

        {dayList.length === 0 ? (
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
              <p className="mb-2 text-sm font-semibold">
                Today{" "}
                <span style={{ color: HU.faint }}>
                  · {selectedDay ? selectedDay.name : "pick a day"}
                </span>
              </p>
              <GymDayPicker
                days={splitDays}
                selectedId={selectedDay?.id ?? null}
                scheduledId={scheduled?.id ?? null}
              />
            </section>

            {selectedDay && (
              <section className="mt-4 grid gap-3 sm:grid-cols-2">
                {dayExercises.map((ex) => {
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
