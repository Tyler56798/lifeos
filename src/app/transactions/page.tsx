import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { TransactionList } from "@/components/transaction-list";

export const dynamic = "force-dynamic";
export const metadata = { title: "Transactions — LifeOS" };

export default async function TransactionsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: transactions }, { data: budgets }, { data: accounts }, { data: flipping }] =
    await Promise.all([
    supabase
      .from("transactions")
      .select("id, date, name, merchant, amount, plaid_category, budget_category, reviewed, pending, refund_status, account_id")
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
  ]);

  const accountNames = Object.fromEntries((accounts ?? []).map((a) => [a.id, a.name]));
  const categories = (budgets ?? []).map((b) => ({
    category: b.category as string,
    behavior: b.behavior as string,
  }));

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between border-b border-neutral-800 px-6 py-4">
        <div className="flex items-baseline gap-4">
          <Link href="/" className="text-lg font-semibold tracking-tight hover:text-neutral-300">
            LifeOS
          </Link>
          <span className="text-sm text-neutral-400">Transactions</span>
        </div>
        <Link href="/" className="text-xs text-neutral-400 hover:text-neutral-200">
          ← Dashboard
        </Link>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-6">
        <TransactionList
          transactions={(transactions ?? []).map((t) => ({
            ...t,
            account_name: t.account_id ? (accountNames[t.account_id] ?? null) : null,
          }))}
          categories={categories}
          flippingAccounts={(flipping ?? []).map((f) => ({
            id: f.id,
            name: f.name.replace(/^Flipping:\s*/, ""),
            value: Number(f.current_value),
          }))}
        />
      </main>
    </div>
  );
}
