import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

// Monthly student-loan amortization (spec §5.2). Runs on the 6th (autopay
// posts the 5th). Idempotent: metadata.last_applied records the month applied.
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: loans, error } = await admin
    .from("accounts")
    .select("id, user_id, name, current_value, metadata")
    .eq("source", "formula");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Current month in the loan's home timezone
  const currentMonth = new Date().toLocaleDateString("en-CA", {
    timeZone: "America/New_York",
  }).slice(0, 7); // YYYY-MM

  const results = [];
  for (const loan of loans ?? []) {
    const meta = (loan.metadata ?? {}) as {
      apr?: number;
      monthly_payment?: number;
      last_applied?: string | null;
    };
    if (!meta.apr || !meta.monthly_payment) {
      results.push({ account: loan.name, skipped: "missing apr/monthly_payment" });
      continue;
    }
    if (meta.last_applied === currentMonth) {
      results.push({ account: loan.name, skipped: `already applied for ${currentMonth}` });
      continue;
    }

    const balance = Number(loan.current_value);
    const interest = balance * (meta.apr / 12);
    const principalPaid = meta.monthly_payment - interest;
    const newBalance = Math.max(0, Number((balance - principalPaid).toFixed(2)));

    const { error: updateErr } = await admin
      .from("accounts")
      .update({
        current_value: newBalance,
        last_updated: new Date().toISOString(),
        metadata: { ...meta, last_applied: currentMonth },
      })
      .eq("id", loan.id);
    if (updateErr) {
      results.push({ account: loan.name, error: updateErr.message });
      continue;
    }
    await admin.from("account_snapshots").insert({
      user_id: loan.user_id,
      account_id: loan.id,
      value: newBalance,
    });
    results.push({
      account: loan.name,
      month: currentMonth,
      interest: Number(interest.toFixed(2)),
      principal_paid: Number(principalPaid.toFixed(2)),
      new_balance: newBalance,
    });
  }

  return NextResponse.json({ ok: true, results });
}
