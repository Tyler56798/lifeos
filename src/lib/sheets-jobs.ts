import "server-only";
import type { AccountBase, Transaction } from "plaid";
import type { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret } from "@/lib/crypto";
import {
  fetchItemAccounts,
  plaidClient,
  syncItemBalancesDetailed,
  type BalanceMode,
  type PlaidItemRow,
} from "@/lib/plaid";
import {
  drainSheetOutbox,
  enqueueSheetDeltas,
  pushSheetBalances,
  sheetsEnabled,
  sheetsStartDate,
  toSheetAccount,
  type AccountGroup,
} from "@/lib/sheets-sync";

type Admin = ReturnType<typeof createAdminClient>;

async function loadItems(admin: Admin, userId: string) {
  const { data } = await admin
    .from("plaid_items")
    .select("id, user_id, item_id, institution_name, access_token_enc, sync_cursor")
    .eq("user_id", userId);
  return (data ?? []) as PlaidItemRow[];
}

function errMessage(err: unknown) {
  const d = (err as { response?: { data?: { error_code?: string; error_message?: string } } })?.response?.data;
  if (d?.error_code) return `${d.error_code}: ${d.error_message ?? ""}`.trim();
  return err instanceof Error ? err.message : String(err);
}

// Balances job (hourly cron + `npm run sync:balances`).
// - list: print every account and exit (no writes anywhere)
// - dryRun: build the payload, write nothing
// - otherwise: refresh LifeOS's own account rows from the same fetch, drain
//   any queued transaction deltas, then POST balances to the sheet.
export async function runSheetBalances(
  admin: Admin,
  userId: string,
  opts: { mode?: BalanceMode; dryRun?: boolean; list?: boolean } = {}
) {
  const mode = opts.mode ?? "cached";
  const readOnly = Boolean(opts.dryRun || opts.list);
  const items = await loadItems(admin, userId);
  const groups: AccountGroup[] = [];
  const errors: { institution: string; error: string }[] = [];

  for (const item of items) {
    try {
      const accounts: AccountBase[] = readOnly
        ? await fetchItemAccounts(item, mode)
        : await syncItemBalancesDetailed(admin, item, mode);
      groups.push({ itemId: item.id, institution: item.institution_name ?? "", accounts });
    } catch (err) {
      const message = errMessage(err);
      errors.push({ institution: item.institution_name ?? "?", error: message });
      console.warn(`[sheets] ${item.institution_name} left out (needs re-link?): ${message}`);
    }
  }

  const table = groups.flatMap((g) => g.accounts.map((a) => toSheetAccount(a, g.institution)));
  if (opts.list) return { mode, accounts: table, errors };

  if (!sheetsEnabled() && !opts.dryRun) {
    return { mode, error: "SHEETS_WEBHOOK_URL / SHEETS_SYNC_TOKEN not set", accounts: table.length, errors };
  }

  const transactions = sheetsEnabled()
    ? await drainSheetOutbox(admin, userId, { dryRun: opts.dryRun })
    : null;
  const balances = await pushSheetBalances(
    admin,
    userId,
    groups,
    items.map((i) => i.id),
    { dryRun: opts.dryRun }
  );
  return { mode, dry_run: Boolean(opts.dryRun), transactions, balances, errors };
}

// One-time backfill: every transaction since SYNC_START_DATE, re-pulled from
// /transactions/get (free) so the sheet gets Plaid's detailed category, which
// LifeOS's own table does not store. Queued, then drained.
export async function runSheetBackfill(
  admin: Admin,
  userId: string,
  opts: { dryRun?: boolean; since?: string } = {}
) {
  const since = opts.since ?? sheetsStartDate();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const items = await loadItems(admin, userId);
  const client = plaidClient();
  const perItem: { institution: string; transactions?: number; error?: string }[] = [];

  for (const item of items) {
    try {
      const access_token = decryptSecret(item.access_token_enc);
      const all: Transaction[] = [];
      let accounts: AccountBase[] = [];
      let total = Infinity;
      while (all.length < total) {
        const { data } = await client.transactionsGet({
          access_token,
          start_date: since,
          end_date: today,
          options: { count: 500, offset: all.length },
        });
        total = data.total_transactions;
        accounts = data.accounts;
        all.push(...data.transactions);
        if (!data.transactions.length) break;
      }
      if (!opts.dryRun) {
        await enqueueSheetDeltas(admin, userId, all, [], accounts, { force: true });
      }
      perItem.push({ institution: item.institution_name ?? "?", transactions: all.length });
    } catch (err) {
      perItem.push({ institution: item.institution_name ?? "?", error: errMessage(err) });
    }
  }

  const drained = opts.dryRun || !sheetsEnabled() ? null : await drainSheetOutbox(admin, userId);
  return { since, dry_run: Boolean(opts.dryRun), items: perItem, sent: drained };
}
