import "server-only";
import { Configuration, PlaidApi, PlaidEnvironments, type AccountBase, type Transaction } from "plaid";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret } from "@/lib/crypto";
import { recomputeRefundsPending } from "@/lib/refunds";
import {
  drainSheetOutbox,
  enqueueSheetDeltas,
  pushSheetBalances,
  sheetsEnabled,
  type AccountGroup,
} from "@/lib/sheets-sync";

export function plaidClient() {
  const env = process.env.PLAID_ENV ?? "production";
  return new PlaidApi(
    new Configuration({
      basePath: PlaidEnvironments[env],
      baseOptions: {
        headers: {
          "PLAID-CLIENT-ID": process.env.PLAID_CLIENT_ID!,
          "PLAID-SECRET": process.env.PLAID_SECRET!,
        },
      },
    })
  );
}

// Map Plaid account type/subtype → our accounts.type
export function accountKind(type: string): "asset" | "liability" {
  return type === "credit" || type === "loan" ? "liability" : "asset";
}

// Map Plaid personal_finance_category.primary → our budget category.
// Deliberately narrow: unmapped spend shows as "Other" and never counts
// against a budget. Gas/transport intentionally unmapped (flipping expense).
const BUDGET_MAP: Record<string, string> = {
  FOOD_AND_DRINK: "Food",
  RENT_AND_UTILITIES: "Rent",
  ENTERTAINMENT: "Subscriptions",
};

export function budgetCategoryFor(plaidPrimary: string | null | undefined): string | null {
  if (!plaidPrimary) return null;
  return BUDGET_MAP[plaidPrimary] ?? null;
}

// The app tracks transactions from this date; anything earlier (Plaid's
// initial ~90-day history pull, late-settling old charges) is ignored.
// Prior months come from the owner's historical net-worth import.
export const TRACKING_START = "2026-07-01";

// Monthly allowance Zelles from the owner's parents (see syncItemTransactions).
const ALLOWANCE_AMOUNTS = [2166, 2300];

const TRANSFER_NAME_RE =
  /payment thank you|mobile payment|autopay|e-?payment|online payment|ach pmt/i;

// Internal money movement (credit-card payments, savings↔checking, Vanguard
// deposits) — classification "Transfer", excluded from all money math.
export function isTransfer(plaidPrimary: string | null | undefined, label: string): boolean {
  if (
    plaidPrimary === "TRANSFER_IN" ||
    plaidPrimary === "TRANSFER_OUT" ||
    plaidPrimary === "LOAN_PAYMENTS"
  ) {
    return true;
  }
  return TRANSFER_NAME_RE.test(label);
}

type Admin = ReturnType<typeof createAdminClient>;

export type PlaidItemRow = {
  id: string;
  user_id: string;
  item_id: string;
  institution_name: string | null;
  access_token_enc: string;
  sync_cursor: string | null;
};

export type BalanceMode = "cached" | "realtime";

function plaidErrorCode(err: unknown): string | undefined {
  return (err as { response?: { data?: { error_code?: string } } })?.response?.data?.error_code;
}

// Accounts + balances for one item.
// "cached" = /accounts/get (free; as of Plaid's last refresh of the item).
// "realtime" = /accounts/balance/get (Plaid Balance product, BILLED PER CALL) —
// manual use only (owner decision 2026-11-30: no scheduled realtime calls).
export async function fetchItemAccounts(
  item: PlaidItemRow,
  mode: BalanceMode = "cached"
): Promise<AccountBase[]> {
  const client = plaidClient();
  const access_token = decryptSecret(item.access_token_enc);
  if (mode === "cached") {
    return (await client.accountsGet({ access_token })).data.accounts;
  }
  try {
    return (await client.accountsBalanceGet({ access_token })).data.accounts;
  } catch (err) {
    // Capital One has no real-time balances for credit cards: it requires
    // min_last_updated_datetime, and may still refuse — fall back to cached.
    if (plaidErrorCode(err) !== "INVALID_FIELD") throw err;
    try {
      const since = new Date(Date.now() - 24 * 3600_000).toISOString();
      return (
        await client.accountsBalanceGet({ access_token, options: { min_last_updated_datetime: since } })
      ).data.accounts;
    } catch (err2) {
      if (plaidErrorCode(err2) !== "LAST_UPDATED_DATETIME_OUT_OF_RANGE") throw err2;
      return (await client.accountsGet({ access_token })).data.accounts;
    }
  }
}

// Pull balances for one item and update the linked accounts rows.
export async function syncItemBalances(admin: Admin, item: PlaidItemRow) {
  return (await syncItemBalancesDetailed(admin, item)).length;
}

export async function syncItemBalancesDetailed(
  admin: Admin,
  item: PlaidItemRow,
  mode: BalanceMode = "cached"
): Promise<AccountBase[]> {
  const data = { accounts: await fetchItemAccounts(item, mode) };

  // Investment accounts deliver no transactions through /transactions/sync, so
  // a money-market dividend is visible only as the balance going up. Accounts
  // with metadata.income_on_increase log every increase as Interest income
  // (owner 2026-09-04: "the only way Vanguard increases unless I say otherwise").
  const { data: existingRows } = await admin
    .from("accounts")
    .select("plaid_account_id, current_value, metadata, name")
    .eq("plaid_item_id", item.id);
  const existing = new Map((existingRows ?? []).map((r) => [r.plaid_account_id, r]));

  for (const acct of data.accounts) {
    // Liabilities report positive balances; store the absolute owed amount.
    const value = Math.abs(acct.balances.current ?? 0);
    const prev = existing.get(acct.account_id);
    if (prev && (prev.metadata as { income_on_increase?: boolean } | null)?.income_on_increase) {
      const delta = Number((value - Number(prev.current_value)).toFixed(2));
      if (delta > 0) {
        const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
        await admin.from("income_events").upsert(
          {
            user_id: item.user_id,
            date: today,
            amount: delta,
            source: `Interest income: ${item.institution_name ?? "investment"} balance increase`,
            plaid_transaction_id: `balance-increase:${acct.account_id}:${today}:${value.toFixed(2)}`,
          },
          { onConflict: "plaid_transaction_id", ignoreDuplicates: true }
        );
      }
    }
    // Include last-4 so same-named accounts (Chase's three "CREDIT CARD"s)
    // don't collide on the unique (user_id, name) constraint.
    const name = `${item.institution_name ?? "Bank"}: ${acct.name}${acct.mask ? ` ••${acct.mask}` : ""}`;
    const { error } = await admin.from("accounts").upsert(
      {
        user_id: item.user_id,
        name,
        type: accountKind(acct.type),
        source: "plaid",
        current_value: value,
        plaid_item_id: item.id,
        plaid_account_id: acct.account_id,
        is_stale_after_days: null,
        last_updated: new Date().toISOString(),
      },
      { onConflict: "plaid_account_id" }
    );
    if (error) {
      throw new Error(`Balance write failed for ${name}: ${error.message}`);
    }
  }
  return data.accounts;
}

// Incremental transactions sync for one item (Plaid /transactions/sync).
export async function syncItemTransactions(admin: Admin, item: PlaidItemRow) {
  const client = plaidClient();
  const accessToken = decryptSecret(item.access_token_enc);
  let cursor = item.sync_cursor ?? undefined;
  let added = 0;
  let hasMore = true;

  // Map plaid_account_id -> our account uuid
  const { data: accts } = await admin
    .from("accounts")
    .select("id, plaid_account_id")
    .eq("plaid_item_id", item.id);
  const acctMap = new Map((accts ?? []).map((a) => [a.plaid_account_id, a.id]));

  // Learned merchant → category rules from the review flow
  const { data: ruleRows } = await admin
    .from("category_rules")
    .select("matcher, budget_category")
    .eq("user_id", item.user_id);
  const rules = new Map((ruleRows ?? []).map((r) => [r.matcher, r.budget_category]));

  // Income-behavior categories: rule-classified inflows must still log an
  // income event, or rule hits silently undercount income (the review route
  // only runs for manual categorizations).
  const { data: incomeCats } = await admin
    .from("budgets")
    .select("category")
    .eq("user_id", item.user_id)
    .eq("behavior", "income");
  const incomeSet = new Set((incomeCats ?? []).map((b) => b.category));

  while (hasMore) {
    const { data } = await client.transactionsSync({
      access_token: accessToken,
      cursor,
      count: 500,
    });

    const incoming = [...data.added, ...data.modified].filter(
      (t) => t.date >= TRACKING_START
    );

    // Never clobber a category the owner already reviewed (modified txs
    // re-arrive from Plaid when they settle).
    const ids = incoming.map((t) => t.transaction_id);
    const { data: reviewedRows } = ids.length
      ? await admin
          .from("transactions")
          .select("plaid_transaction_id")
          .in("plaid_transaction_id", ids)
          .eq("reviewed", true)
      : { data: [] };
    const reviewedIds = new Set((reviewedRows ?? []).map((r) => r.plaid_transaction_id));

    const classify = (t: Transaction): { category: string | null; reviewed: boolean } => {
      const label = `${t.name ?? ""} ${t.merchant_name ?? ""}`;
      const matcher = (t.merchant_name ?? t.name ?? "").toLowerCase().trim();
      if (rules.has(matcher)) return { category: rules.get(matcher) ?? null, reviewed: true };
      if (isTransfer(t.personal_finance_category?.primary, label)) {
        return { category: "Transfer", reviewed: true };
      }
      return {
        category: budgetCategoryFor(t.personal_finance_category?.primary),
        reviewed: false,
      };
    };

    const baseRow = (t: Transaction) => ({
      user_id: item.user_id,
      account_id: acctMap.get(t.account_id) ?? null,
      plaid_transaction_id: t.transaction_id,
      date: t.date,
      name: t.name,
      merchant: t.merchant_name ?? null,
      amount: t.amount,
      plaid_category: t.personal_finance_category?.primary ?? null,
      pending: t.pending,
    });

    const freshRows = incoming
      .filter((t) => !reviewedIds.has(t.transaction_id))
      .map((t) => {
        const { category, reviewed } = classify(t);
        return { ...baseRow(t), budget_category: category, reviewed };
      });
    const settledRows = incoming
      .filter((t) => reviewedIds.has(t.transaction_id))
      .map(baseRow);

    if (freshRows.length) {
      await admin.from("transactions").upsert(freshRows, { onConflict: "plaid_transaction_id" });
      // Rule-classified loan payments apply the amortization step (month-guarded)
      for (const row of freshRows) {
        if (row.budget_category === "Student loan payment" && Number(row.amount) > 0) {
          await applyStudentLoanPayment(admin, item.user_id, Number(row.amount), row.date);
        }
        // Rule-classified income inflows log their income event (deduped;
        // never clobbers a split-adjusted event from the review flow).
        if (
          row.reviewed &&
          row.budget_category &&
          incomeSet.has(row.budget_category) &&
          Number(row.amount) < 0
        ) {
          await admin.from("income_events").upsert(
            {
              user_id: item.user_id,
              date: row.date,
              amount: Math.abs(Number(row.amount)),
              source: `${row.budget_category}: ${row.merchant ?? row.name ?? "unknown"} (rule)`,
              plaid_transaction_id: row.plaid_transaction_id,
            },
            { onConflict: "plaid_transaction_id", ignoreDuplicates: true }
          );
        }
      }
    }
    if (settledRows.length) {
      await admin.from("transactions").upsert(settledRows, { onConflict: "plaid_transaction_id" });
    }
    added += data.added.length;

    // Auto-log the parental allowance: incoming Zelle of one of the known
    // allowance amounts (Plaid reports inflows as negative amounts). $2,166
    // through Sep 2026; $2,300 from Oct 2026 (owner, 2026-12-01). Deduped on
    // the transaction id.
    for (const t of data.added) {
      if (t.date < TRACKING_START) continue;
      const label = `${t.name ?? ""} ${t.merchant_name ?? ""}`.toLowerCase();
      const inflow = -t.amount; // positive when money came in
      if (label.includes("zelle") && ALLOWANCE_AMOUNTS.some((amt) => Math.abs(inflow - amt) < 1)) {
        await admin.from("income_events").upsert(
          {
            user_id: item.user_id,
            date: t.date,
            amount: inflow,
            source: "allowance (auto-detected Zelle)",
            plaid_transaction_id: t.transaction_id,
          },
          { onConflict: "plaid_transaction_id", ignoreDuplicates: true }
        );
      }
    }
    // Forward the same deltas to the Google Sheet (queued; drained after the
    // whole sync so a sheet outage never blocks LifeOS).
    await enqueueSheetDeltas(
      admin,
      item.user_id,
      [...data.added, ...data.modified],
      data.removed.map((r) => r.transaction_id),
      data.accounts
    );

    if (data.removed.length) {
      await admin
        .from("transactions")
        .delete()
        .in("plaid_transaction_id", data.removed.map((r) => r.transaction_id));
    }

    cursor = data.next_cursor;
    hasMore = data.has_more;
  }

  await admin
    .from("plaid_items")
    .update({ sync_cursor: cursor, last_synced: new Date().toISOString() })
    .eq("id", item.id);

  await matchRefunds(admin, item.user_id);
  return added;
}

// Pair refund credits with their pending charges: same merchant, equal-and-
// opposite amount. Both drop out of the math (category Refund) and the
// refund task auto-completes.
export async function matchRefunds(admin: Admin, userId: string) {
  const { data: pending } = await admin
    .from("transactions")
    .select("id, merchant, name, amount, account_id, date")
    .eq("user_id", userId)
    .eq("refund_status", "pending")
    .gt("amount", 0);
  if (!pending?.length) return;

  const used = new Set<string>();
  for (const charge of pending) {
    const label = (charge.merchant ?? charge.name ?? "").toLowerCase();
    // A refund is the exact amount back, on the card it was charged to
    // (owner 2026-09-04). Same merchant is the tie-breaker when the card has
    // several equal credits; a same-merchant credit on another account also
    // counts. Credits before the charge are never refunds of it.
    const { data: credits } = await admin
      .from("transactions")
      .select("id, merchant, name, amount, account_id, date")
      .eq("user_id", userId)
      .is("refund_status", null)
      .lt("amount", -Number(charge.amount) - 0.01)
      .gt("amount", -Number(charge.amount) + 0.01)
      .gte("date", charge.date);
    const candidates = (credits ?? []).filter((c) => !used.has(c.id));
    const sameMerchant = (c: { merchant: string | null; name: string | null }) =>
      label.length > 0 && (c.merchant ?? c.name ?? "").toLowerCase().includes(label.split(" ")[0]);
    const credit =
      candidates.find((c) => c.account_id === charge.account_id && sameMerchant(c)) ??
      candidates.find((c) => c.account_id === charge.account_id) ??
      candidates.find(sameMerchant);
    if (!credit) continue;
    used.add(credit.id);

    await admin
      .from("transactions")
      .update({ refund_status: "refunded", budget_category: "Refund", reviewed: true })
      .in("id", [charge.id, credit.id]);
    await admin
      .from("tasks")
      .update({ status: "done", completed_at: new Date().toISOString() })
      .eq("user_id", userId)
      .neq("status", "done")
      .ilike("title", `Get refund: ${charge.merchant ?? charge.name ?? ""}%`);
  }
}

// Zero out earmark accounts when their matching withdrawal posts — e.g. the
// mailed rent check finally getting cashed.
export async function autoClearEarmarks(admin: Admin, userId: string) {
  const { data: earmarks } = await admin
    .from("accounts")
    .select("id, name, current_value, metadata, last_updated")
    .eq("user_id", userId)
    .gt("current_value", 0)
    .not("metadata->auto_clear", "is", null);

  for (const e of earmarks ?? []) {
    const meta = e.metadata as {
      auto_clear?: { pattern?: string; amount?: number; tolerance?: number; category?: string | null; recur?: string };
      cleared_by?: string;
      cleared_history?: { cleared_at: string; cleared_by: string }[];
    } & Record<string, unknown>;
    const cfg = meta.auto_clear;
    if (!cfg?.amount) continue;
    // A recurring earmark re-arms after each clear; never re-clear against a
    // transaction that already cleared a previous cycle.
    const usedTxIds = new Set(
      [meta.cleared_by, ...(meta.cleared_history ?? []).map((h) => h.cleared_by)].filter(Boolean)
    );
    let rx: RegExp;
    try {
      rx = new RegExp(cfg.pattern ?? "check", "i");
    } catch {
      rx = /check/i;
    }
    const tolerance = cfg.tolerance ?? 1;
    // Look for the withdrawal from a few days before the earmark was set
    const since = new Date(new Date(e.last_updated).getTime() - 3 * 86400000)
      .toISOString()
      .slice(0, 10);

    const { data: candidates } = await admin
      .from("transactions")
      .select("id, name, merchant, amount, date")
      .eq("user_id", userId)
      .gt("amount", 0)
      .gte("date", since);
    const match = (candidates ?? []).find(
      (t) =>
        Math.abs(Number(t.amount) - Number(cfg.amount)) <= tolerance &&
        rx.test(`${t.name ?? ""} ${t.merchant ?? ""}`) &&
        !usedTxIds.has(t.id)
    );
    if (!match) continue;

    const clearedAt = new Date().toISOString();
    await admin
      .from("accounts")
      .update({
        current_value: 0,
        last_updated: clearedAt,
        metadata: {
          ...meta,
          cleared_by: match.id,
          cleared_at: clearedAt,
          cleared_history: [
            ...(meta.cleared_history ?? []),
            { cleared_at: clearedAt, cleared_by: match.id },
          ],
        },
      })
      .eq("id", e.id);
    await admin.from("account_snapshots").insert({ user_id: userId, account_id: e.id, value: 0 });
    await admin
      .from("transactions")
      .update({ budget_category: cfg.category ?? null, reviewed: true })
      .eq("id", match.id);
  }
}

// Re-arm recurring earmarks (auto_clear.recur === "monthly"). The rent
// earmark is the money sitting in checking that is NOT the owner's: it comes
// back as the roommates' Zelles land (auto_clear.rearm_on — pattern +
// min_amount — grows it by each matching inflow since the last clear, capped
// at the full amount) and reaches the full amount at the start of the new ET
// month at the latest (the owner's own share is due then too). Cleared again
// by autoClearEarmarks when the check is cashed. Owner rule 2026-09-04: the
// roommates' money must never read as his net worth, even at a month-end.
export async function rearmRecurringEarmarks(admin: Admin, userId: string) {
  const { data: earmarks } = await admin
    .from("accounts")
    .select("id, name, current_value, metadata")
    .eq("user_id", userId)
    .not("metadata->auto_clear", "is", null);

  const monthET = new Date()
    .toLocaleDateString("en-CA", { timeZone: "America/New_York" })
    .slice(0, 7);

  for (const e of earmarks ?? []) {
    const meta = e.metadata as {
      auto_clear?: {
        amount?: number;
        recur?: string;
        rearm_on?: { pattern?: string; min_amount?: number };
      };
      cleared_at?: string;
      cleared_history?: { cleared_at: string }[];
    } & Record<string, unknown>;
    const cfg = meta.auto_clear;
    if (cfg?.recur !== "monthly" || !cfg.amount) continue;
    const lastCleared =
      meta.cleared_at ?? meta.cleared_history?.[meta.cleared_history.length - 1]?.cleared_at;
    // Never before the first clear — the owner arms it manually the first time.
    if (!lastCleared) continue;
    const current = Number(e.current_value);
    if (current >= cfg.amount) continue;

    let target = 0;
    if (String(lastCleared).slice(0, 7) < monthET) {
      target = cfg.amount; // new month: the whole check is owed
    } else if (cfg.rearm_on?.pattern) {
      // Same month as the clear: arm by what the roommates have sent so far.
      let rx: RegExp;
      try {
        rx = new RegExp(cfg.rearm_on.pattern, "i");
      } catch {
        continue;
      }
      const minAmount = cfg.rearm_on.min_amount ?? 0;
      const since = String(lastCleared).slice(0, 10);
      const { data: inflows } = await admin
        .from("transactions")
        .select("name, merchant, amount, date")
        .eq("user_id", userId)
        .lt("amount", 0)
        .gte("date", since);
      const received = (inflows ?? [])
        .filter((t) => rx.test(`${t.name ?? ""} ${t.merchant ?? ""}`) && -Number(t.amount) >= minAmount)
        .reduce((s, t) => s - Number(t.amount), 0);
      target = Math.min(cfg.amount, Number(received.toFixed(2)));
    }
    if (target <= current) continue;

    await admin
      .from("accounts")
      .update({ current_value: target, last_updated: new Date().toISOString() })
      .eq("id", e.id);
    await admin.from("account_snapshots").insert({ user_id: userId, account_id: e.id, value: target });
  }
}

// Payables: money the owner owes someone (income splits — roommate's half of
// the couch sale). Settled by an OUTGOING Zelle/Venmo of ≈ the owed amount.
export const PAYABLES: {
  account: string;
  repayCategory: string;
  repayPattern: RegExp;
  tolerance: number;
}[] = [
  {
    account: "I owe roommate",
    repayCategory: "Roommate payback",
    repayPattern: /venmo|zelle/i,
    tolerance: 15,
  },
];

// Detect the outgoing transfer that pays a payable down and flag it for the
// owner to APPROVE — same mechanics as receivables, opposite direction.
export async function autoClearPayables(admin: Admin, userId: string) {
  for (const cfg of PAYABLES) {
    const { data: pay } = await admin
      .from("accounts")
      .select("id, current_value, metadata, last_updated")
      .eq("user_id", userId)
      .eq("name", cfg.account)
      .gt("current_value", 0)
      .maybeSingle();
    if (!pay) continue;

    const owed = Number(pay.current_value);
    const meta = (pay.metadata ?? {}) as {
      cleared_txs?: string[];
      ignored_txs?: string[];
      pending_clear?: { tx_id: string };
    } & Record<string, unknown>;
    if (meta.pending_clear) continue;
    const skip = new Set([...(meta.cleared_txs ?? []), ...(meta.ignored_txs ?? [])]);
    const since = new Date(new Date(pay.last_updated).getTime() - 3 * 86400000)
      .toISOString()
      .slice(0, 10);

    const { data: outflows } = await admin
      .from("transactions")
      .select("id, plaid_transaction_id, name, merchant, amount, date")
      .eq("user_id", userId)
      .gt("amount", 0)
      .gte("date", since);
    const match = (outflows ?? []).find((t) => {
      const label = `${t.name ?? ""} ${t.merchant ?? ""}`;
      return (
        cfg.repayPattern.test(label) &&
        Math.abs(Number(t.amount) - owed) <= cfg.tolerance &&
        !skip.has(t.plaid_transaction_id)
      );
    });
    if (!match) continue;

    await admin
      .from("accounts")
      .update({
        metadata: {
          ...meta,
          pending_clear: {
            tx_id: match.plaid_transaction_id,
            amount: Number(match.amount),
            date: match.date,
            label: match.merchant ?? match.name ?? "payment",
          },
        },
      })
      .eq("id", pay.id);
  }
}

// Apply a real student-loan payment (e.g. a UAS transaction) to the formula
// loan: balance -= (payment - interest). Guarded by metadata.last_applied so
// the monthly cron and the transaction path never double-apply.
export async function applyStudentLoanPayment(
  admin: Admin,
  userId: string,
  paymentAmount: number,
  txDate: string
) {
  const { data: loan } = await admin
    .from("accounts")
    .select("id, name, current_value, metadata")
    .eq("user_id", userId)
    .eq("source", "formula")
    .maybeSingle();
  if (!loan) return { skipped: "no formula loan account" };

  const meta = (loan.metadata ?? {}) as {
    apr?: number;
    last_applied?: string | null;
  } & Record<string, unknown>;
  const month = txDate.slice(0, 7);
  if (meta.last_applied === month) {
    return { skipped: `already applied for ${month}` };
  }
  if (!meta.apr) return { skipped: "loan missing apr" };

  const balance = Number(loan.current_value);
  const interest = balance * (meta.apr / 12);
  const principal = paymentAmount - interest;
  const newBalance = Math.max(0, Number((balance - principal).toFixed(2)));

  await admin
    .from("accounts")
    .update({
      current_value: newBalance,
      last_updated: new Date().toISOString(),
      metadata: { ...meta, last_applied: month },
    })
    .eq("id", loan.id);
  await admin
    .from("account_snapshots")
    .insert({ user_id: userId, account_id: loan.id, value: newBalance });
  return {
    ok: true,
    month,
    payment: paymentAmount,
    interest: Number(interest.toFixed(2)),
    principal_paid: Number(principal.toFixed(2)),
    new_balance: newBalance,
  };
}

// Plaid errors carry the useful code in response.data (ITEM_LOGIN_REQUIRED
// etc.); surface that rather than axios' "Request failed with status code 400".
function plaidErrorMessage(err: unknown): string {
  const data = (err as { response?: { data?: { error_code?: string; error_message?: string } } })
    ?.response?.data;
  if (data?.error_code || data?.error_message) {
    return [data.error_code, data.error_message].filter(Boolean).join(": ");
  }
  return err instanceof Error ? err.message : "sync failed";
}

export async function syncAllItems(admin: Admin, userId: string, onlyItemId?: string) {
  let query = admin
    .from("plaid_items")
    .select("id, user_id, item_id, institution_name, access_token_enc, sync_cursor")
    .eq("user_id", userId);
  if (onlyItemId) query = query.eq("id", onlyItemId);
  const { data: items } = await query;

  const results = [];
  const groups: AccountGroup[] = [];
  for (const item of (items ?? []) as PlaidItemRow[]) {
    try {
      const acctList = await syncItemBalancesDetailed(admin, item);
      const accounts = acctList.length;
      const transactions = await syncItemTransactions(admin, item);
      results.push({ institution: item.institution_name, accounts, new_transactions: transactions });
      groups.push({ itemId: item.id, institution: item.institution_name ?? "", accounts: acctList });
      await admin
        .from("plaid_items")
        .update({ last_error: null, last_error_at: null })
        .eq("id", item.id);
    } catch (err) {
      const message = plaidErrorMessage(err);
      results.push({ institution: item.institution_name, error: message });
      // Remembered per institution so the finance page can offer Reconnect.
      await admin
        .from("plaid_items")
        .update({ last_error: message.slice(0, 300), last_error_at: new Date().toISOString() })
        .eq("id", item.id);
    }
  }
  await autoClearEarmarks(admin, userId);
  await rearmRecurringEarmarks(admin, userId);
  await recomputeRefundsPending(admin, userId);
  await autoClearPayables(admin, userId);

  // Google Sheet: send queued transaction deltas, then balances. A partial
  // sync (onlyItemId) skips balances so other items are not seen as removed.
  if (sheetsEnabled()) {
    try {
      const tx = await drainSheetOutbox(admin, userId);
      console.log(`[sheets] transactions sent: +${tx.sent_upserts} / -${tx.sent_removes}`);
      if (!onlyItemId) {
        const { data: allItems } = await admin.from("plaid_items").select("id").eq("user_id", userId);
        const bal = await pushSheetBalances(admin, userId, groups, (allItems ?? []).map((i) => i.id));
        console.log("[sheets] balances:", JSON.stringify(bal));
      }
    } catch (err) {
      console.error(`[sheets] push failed (will retry next run): ${err instanceof Error ? err.message : err}`);
    }
  }
  for (const r of results) {
    if ("error" in r) console.warn(`[plaid] ${r.institution} needs attention: ${r.error}`);
  }
  return results;
}
