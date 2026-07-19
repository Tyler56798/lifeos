import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SignOutButton } from "@/components/sign-out-button";

const modules = [
  {
    title: "Net worth",
    phase: "Phase 1",
    detail: "Accounts, daily snapshots, and the trend toward $100k.",
  },
  {
    title: "Budget",
    phase: "Phase 2",
    detail: "Plaid transactions mapped to category limits.",
  },
  {
    title: "Goals",
    phase: "Phase 3",
    detail: "$100k net worth and $10k/month by May 2027.",
  },
  {
    title: "Health",
    phase: "Phase 4",
    detail: "Weight, blood pressure, macros, Oura, labs, DEXA.",
  },
  {
    title: "Supplements",
    phase: "Phase 5",
    detail: "Take-today list, cycles, tolerance breaks.",
  },
  {
    title: "Tasks",
    phase: "Phase 5",
    detail: "Voice tasks with commitments and the nag engine.",
  },
];

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between border-b border-neutral-800 px-6 py-4">
        <h1 className="text-lg font-semibold tracking-tight">LifeOS</h1>
        <SignOutButton />
      </header>

      <main className="flex-1 px-6 py-8">
        <div className="mx-auto grid max-w-4xl gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {modules.map((m) => (
            <div
              key={m.title}
              className="rounded-xl border border-neutral-800 bg-neutral-950 p-5"
            >
              <div className="mb-2 flex items-baseline justify-between">
                <h2 className="text-sm font-medium">{m.title}</h2>
                <span className="text-[10px] uppercase tracking-wider text-neutral-500">
                  {m.phase}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-neutral-400">
                {m.detail}
              </p>
            </div>
          ))}
        </div>
      </main>

      <footer className="border-t border-neutral-800 px-6 py-4">
        <div className="mx-auto max-w-4xl">
          <input
            type="text"
            disabled
            placeholder="Chat comes online in Phase 1 — talk to log anything."
            className="w-full rounded-xl border border-neutral-800 bg-neutral-900 px-4 py-3 text-sm text-neutral-500 placeholder:text-neutral-600"
          />
        </div>
      </footer>
    </div>
  );
}
