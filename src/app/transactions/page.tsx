import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { TransactionList } from "@/components/transaction-list";
import { AppShell } from "@/components/app-shell";
import { getShellData } from "@/lib/shell-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Transactions — LifeOS" };

export default async function TransactionsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: transactions }, { data: budgets }, { data: accounts }, { data: flipping }, shell] =
    await Promise.all([
      supabase
        .from("transactions")
        .select(
          "id, date, name, merchant, amount, plaid_category, budget_category, reviewed, pending, refund_status, account_id, my_share, split_allocations"
        )
        .gte("date", "2026-07-01")
        .order("date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(150),
      supabase.from("budgets").select("category, behavior").order("category"),
      supabase.from("accounts").select("id, name").eq("source", "plaid"),
      supabase
        .from("accounts")
        .select("id, name, current_value")
        .eq("source", "manual")
        .like("name", "Flipping:%")
        .gt("current_value", 0),
      getShellData(supabase),
    ]);

  const accountNames = Object.fromEntries((accounts ?? []).map((a) => [a.id, a.name]));
  // People previously named in splits, offered as autocomplete suggestions
  const knownPeople = [
    ...new Set(
      (transactions ?? []).flatMap(
        (t) =>
          ((t.split_allocations ?? []) as { name: string }[]).map((a) => a.name) ?? []
      )
    ),
  ].sort();
  const categories = (budgets ?? []).map((b) => ({
    category: b.category as string,
    behavior: b.behavior as string,
  }));

  return (
    <AppShell active="transactions" chatMessages={shell.chatMessages} notifications={shell.notifications} smolovActive={shell.smolovActive} demoMode={shell.demoMode} role={shell.role}>
      <div className="mx-auto w-full max-w-5xl">
        <h1 className="text-4xl font-medium tracking-tight" style={{ color: "#17181a" }}>
          Transactions
        </h1>
        <p className="mt-2 text-xs font-semibold" style={{ color: "#17181a" }}>
          Review, categorize, split, and flag — every correction teaches a rule
        </p>
        <div className="mt-5">
          <TransactionList
            transactions={(transactions ?? []).map((t) => ({
              ...t,
              account_name: t.account_id ? (accountNames[t.account_id] ?? null) : null,
            }))}
            categories={categories}
            knownPeople={knownPeople}
            flippingAccounts={(flipping ?? []).map((f) => ({
              id: f.id,
              name: f.name.replace(/^Flipping:\s*/, ""),
              value: Number(f.current_value),
            }))}
          />
        </div>
      </div>
    </AppShell>
  );
}
