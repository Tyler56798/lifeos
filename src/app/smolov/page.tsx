import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { getShellData } from "@/lib/shell-data";
import { HU } from "@/lib/palette";
import { SmolovPanel } from "@/components/smolov-panel";
import { todayET } from "@/lib/supplements";
import { smolovState, smolovSurplusActive, type GymSet, type SmolovSettings } from "@/lib/gym";

export const dynamic = "force-dynamic";
export const metadata = { title: "Smolov Jr — LifeOS" };

export default async function SmolovPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const today = todayET();
  const [{ data: smolovRow }, shell] = await Promise.all([
    supabase.from("user_settings").select("value").eq("key", "smolov").maybeSingle(),
    getShellData(supabase),
  ]);
  const smolov = (smolovRow?.value ?? null) as SmolovSettings | null;
  if (!smolov) redirect("/gym");

  const [{ data: sets }, { data: ouraToday }] = await Promise.all([
    supabase
      .from("gym_sets")
      .select("exercise_id, date, set_number, weight, reps")
      .eq("exercise_id", smolov.exercise_id)
      .gte("date", smolov.start)
      .order("date")
      .order("set_number"),
    supabase.from("oura_daily").select("readiness").eq("date", today).maybeSingle(),
  ]);

  const setList = ((sets ?? []) as GymSet[]).map((s) => ({ ...s, weight: Number(s.weight) }));
  const state = smolovState(smolov, today, setList);
  const todaySets = setList.filter((s) => s.date === today);
  const sessionsDone = new Set(setList.map((s) => s.date)).size;
  const readiness = ouraToday?.readiness != null ? Number(ouraToday.readiness) : null;

  return (
    <AppShell active="smolov" chatMessages={shell.chatMessages} notifications={shell.notifications} smolovActive={shell.smolovActive} demoMode={shell.demoMode} role={shell.role}>
      <div className="mx-auto w-full max-w-5xl" style={{ color: HU.ink }}>
        <h1 className="text-4xl font-medium tracking-tight">Smolov Jr</h1>
        <p className="mt-2 text-xs font-semibold">
          Three weeks, twelve sessions, one bench. Log real reps — the next week&apos;s weights
          are earned from them.
        </p>

        {readiness != null && readiness < 70 && state.session && (
          <div
            className="mt-4 rounded-xl border px-4 py-3 text-sm"
            style={{ borderColor: "#e5b567", background: "#fdf6e8", color: "#7a5b1e" }}
          >
            ⚠ Readiness is {readiness} this morning. A grinder session on a bad recovery day is
            how cycles end early — eat and hydrate hard today, push the session to tomorrow if
            your warm-ups feel heavy, and shift the rest of the week back a day.
          </div>
        )}

        <div className="mt-5">
          <SmolovPanel
            state={state}
            oneRm={smolov.one_rm}
            start={smolov.start}
            exerciseId={smolov.exercise_id}
            todaySets={todaySets}
            sessionsDone={sessionsDone}
            surplusOn={smolovSurplusActive(smolov, today)}
          />
        </div>

        <p className="mt-4 text-xs" style={{ color: HU.faint }}>
          Accessory work for today lives on the{" "}
          <Link href="/gym" className="underline" style={{ color: HU.accent }}>
            Gym tab
          </Link>{" "}
          — pulled from your own split, pared down to what recovery allows. Voice still works:
          &ldquo;bench 130 for 6&rdquo; checks off the next set.
        </p>
      </div>
    </AppShell>
  );
}
