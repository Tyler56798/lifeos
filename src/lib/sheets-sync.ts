import "server-only";
import type { AccountBase, Transaction } from "plaid";
import type { createAdminClient } from "@/lib/supabase/admin";

// Plaid -> Google Sheets ("Finance" sheet) sync. Spec: plaid-to-sheets-cursor-spec.md.
// The sheet side is an Apps Script web app (SHEETS_WEBHOOK_URL) that upserts
// by transaction_id / account_id, so every send here is safe to retry.
// Never log the webhook URL or the sync token.

type Admin = ReturnType<typeof createAdminClient>;

export function sheetsStartDate() {
  return process.env.SYNC_START_DATE || "2026-11-01";
}

export function sheetsEnabled() {
  return Boolean(process.env.SHEETS_WEBHOOK_URL && process.env.SHEETS_SYNC_TOKEN);
}

export type SheetTxn = {
  transaction_id: string;
  pending_transaction_id: string | null;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number; // Plaid sign convention: positive = money out. Never flipped.
  pending: boolean;
  account_name: string;
  account_mask: string;
  pfc_primary: string;
  pfc_detailed: string;
  check_number: string | null; // backup signal for the sheet's "Rent check" rule
};

export type SheetAccount = {
  account_id: string;
  institution_name: string;
  name: string;
  official_name: string | null;
  mask: string;
  type: string;
  subtype: string;
  current: number | null;
  available: number | null;
  limit: number | null;
  iso_currency_code: string | null;
};

export function toSheetTxn(t: Transaction, accounts: Map<string, AccountBase>): SheetTxn {
  const acct = accounts.get(t.account_id);
  return {
    transaction_id: t.transaction_id,
    pending_transaction_id: t.pending_transaction_id ?? null,
    date: t.date,
    name: t.name ?? "",
    merchant_name: t.merchant_name ?? null,
    amount: t.amount,
    pending: t.pending,
    account_name: acct?.official_name || acct?.name || "Account",
    account_mask: acct?.mask ?? "",
    pfc_primary: t.personal_finance_category?.primary ?? "",
    pfc_detailed: t.personal_finance_category?.detailed ?? "",
    check_number: t.check_number ?? null,
  };
}

export function toSheetAccount(a: AccountBase, institution: string): SheetAccount {
  return {
    account_id: a.account_id,
    institution_name: institution,
    name: a.name,
    official_name: a.official_name ?? null,
    mask: a.mask ?? "",
    type: String(a.type ?? ""),
    subtype: String(a.subtype ?? ""),
    current: a.balances.current ?? null,
    available: a.balances.available ?? null,
    limit: a.balances.limit ?? null,
    iso_currency_code: a.balances.iso_currency_code ?? null,
  };
}

// Called from the normal Plaid sync for every /transactions/sync page.
// Best effort: a failure here is logged and never breaks the LifeOS sync.
export async function enqueueSheetDeltas(
  admin: Admin,
  userId: string,
  upserts: Transaction[],
  removedIds: string[],
  accounts: AccountBase[],
  opts: { force?: boolean } = {}
) {
  if (!opts.force && !sheetsEnabled()) return 0;
  const start = sheetsStartDate();
  const acctMap = new Map(accounts.map((a) => [a.account_id, a]));
  const rows = [
    ...upserts
      .filter((t) => t.date >= start)
      .map((t) => ({
        user_id: userId,
        op: "upsert" as const,
        transaction_id: t.transaction_id,
        payload: toSheetTxn(t, acctMap),
      })),
    ...removedIds.map((id) => ({
      user_id: userId,
      op: "remove" as const,
      transaction_id: id,
      payload: null,
    })),
  ];
  if (!rows.length) return 0;
  const { error } = await admin.from("sheet_outbox").insert(rows);
  if (error) console.error(`[sheets] outbox insert failed: ${error.message}`);
  return error ? 0 : rows.length;
}

async function postToSheet(body: Record<string, unknown>) {
  const url = process.env.SHEETS_WEBHOOK_URL;
  const token = process.env.SHEETS_SYNC_TOKEN;
  if (!url || !token) throw new Error("SHEETS_WEBHOOK_URL / SHEETS_SYNC_TOKEN not set");
  // Apps Script /exec answers with a 302 to googleusercontent.com; fetch follows
  // it (as a GET) and the final body is the JSON result.
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, ...body }),
    redirect: "follow",
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`sheet returned non-JSON (HTTP ${res.status})`);
  }
  if (!json || json.ok !== true) {
    throw new Error(`sheet error: ${String(json?.error ?? "unknown").slice(0, 300)}`);
  }
  return json;
}

const CHUNK = 250;

// Sends queued transaction deltas, oldest first. Per transaction the last
// queued op wins (a pending charge that was upserted then removed is only
// removed). Outbox rows are deleted only after their chunk is accepted.
export async function drainSheetOutbox(admin: Admin, userId: string, opts: { dryRun?: boolean } = {}) {
  const totals = { sent_upserts: 0, sent_removes: 0, chunks: 0, queued: 0 };
  for (let pass = 0; pass < 20; pass++) {
    const { data: rows, error } = await admin
      .from("sheet_outbox")
      .select("id, op, transaction_id, payload")
      .eq("user_id", userId)
      .order("id", { ascending: true })
      .limit(1000);
    if (error) throw new Error(`outbox read failed: ${error.message}`);
    if (!rows?.length) break;

    const latest = new Map<string, { tid: string; op: string; payload: SheetTxn | null; ids: number[] }>();
    for (const r of rows) {
      const prev = latest.get(r.transaction_id);
      latest.set(r.transaction_id, {
        tid: r.transaction_id,
        op: r.op,
        payload: r.payload as SheetTxn | null,
        ids: [...(prev?.ids ?? []), r.id],
      });
    }
    const entries = [...latest.values()];
    totals.queued += entries.length;
    if (opts.dryRun) {
      totals.sent_upserts += entries.filter((e) => e.op === "upsert").length;
      totals.sent_removes += entries.filter((e) => e.op === "remove").length;
      break;
    }

    for (let i = 0; i < entries.length; i += CHUNK) {
      const chunk = entries.slice(i, i + CHUNK);
      const modified = chunk.filter((e) => e.op === "upsert" && e.payload).map((e) => e.payload);
      const removed = chunk
        .filter((e) => e.op === "remove")
        .map((e) => ({ transaction_id: e.tid }));
      await postToSheet({ kind: "transactions", added: [], modified, removed });
      const ids = chunk.flatMap((e) => e.ids);
      const { error: delErr } = await admin.from("sheet_outbox").delete().in("id", ids);
      if (delErr) throw new Error(`outbox delete failed: ${delErr.message}`);
      totals.sent_upserts += modified.length;
      totals.sent_removes += removed.length;
      totals.chunks++;
    }
    if (rows.length < 1000) break;
  }
  return totals;
}

export type AccountGroup = { itemId: string; institution: string; accounts: AccountBase[] };

// One POST with every account from every healthy Item. Errored Items are left
// out entirely (the sheet keeps their last good values; never send zeros).
export async function pushSheetBalances(
  admin: Admin,
  userId: string,
  groups: AccountGroup[],
  allItemIds: string[],
  opts: { dryRun?: boolean; asOf?: string } = {}
) {
  const accounts = groups.flatMap((g) => g.accounts.map((a) => toSheetAccount(a, g.institution)));
  const currentIds = new Set(accounts.map((a) => a.account_id));
  const healthyItems = new Set(groups.map((g) => g.itemId));
  const knownItems = new Set(allItemIds);

  const { data: sent } = await admin
    .from("sheet_accounts_sent")
    .select("account_id, plaid_item_id")
    .eq("user_id", userId);
  const removed = (sent ?? [])
    .filter(
      (s) =>
        !currentIds.has(s.account_id) &&
        // Item deleted, or a healthy Item no longer reports the account.
        (!s.plaid_item_id || !knownItems.has(s.plaid_item_id) || healthyItems.has(s.plaid_item_id))
    )
    .map((s) => s.account_id);

  const payload = {
    kind: "balances",
    as_of: opts.asOf ?? new Date().toISOString(),
    accounts,
    removed_account_ids: removed,
  };
  if (opts.dryRun) return { dry_run: true, accounts, removed_account_ids: removed };
  if (!accounts.length && !removed.length) return { skipped: "no healthy accounts" };

  const result = await postToSheet(payload);

  const now = new Date().toISOString();
  const sentRows = groups.flatMap((g) =>
    g.accounts.map((a) => ({ user_id: userId, account_id: a.account_id, plaid_item_id: g.itemId, last_sent_at: now }))
  );
  if (sentRows.length) {
    await admin.from("sheet_accounts_sent").upsert(sentRows, { onConflict: "user_id,account_id" });
  }
  if (removed.length) {
    await admin.from("sheet_accounts_sent").delete().eq("user_id", userId).in("account_id", removed);
  }
  return {
    accounts_added: result.accounts_added,
    accounts_updated: result.accounts_updated,
    accounts_removed: result.accounts_removed,
    snapshot: result.snapshot,
  };
}
