export type Account = {
  id: string;
  name: string;
  display_name?: string | null; // owner-facing rename; Plaid sync never touches it
  hidden?: boolean; // dropped from the account lists (still counted in totals)
  type: "asset" | "liability";
  source: "manual" | "formula" | "plaid" | "kbb";
  current_value: number;
  metadata: Record<string, unknown>;
  is_stale_after_days: number | null;
  last_updated: string;
};

export function netWorthTotals(accounts: Pick<Account, "type" | "current_value">[]) {
  let totalAssets = 0;
  let totalLiabilities = 0;
  for (const a of accounts) {
    const v = Number(a.current_value);
    if (a.type === "asset") totalAssets += v;
    else totalLiabilities += v;
  }
  return {
    totalAssets,
    totalLiabilities,
    netWorth: totalAssets - totalLiabilities,
  };
}

export function isStale(account: Pick<Account, "is_stale_after_days" | "last_updated">) {
  if (account.is_stale_after_days == null) return false;
  const ageMs = Date.now() - new Date(account.last_updated).getTime();
  return ageMs > account.is_stale_after_days * 24 * 60 * 60 * 1000;
}

export const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

// The ET calendar day a net-worth capture represents: anything before 03:00
// ET belongs to the day that just ended (the nightly cron runs 00:10 ET).
// Matches the SQL backfill in migration 0025.
export function snapshotAsOf(now: Date): string {
  return new Date(now.getTime() - 3 * 3600 * 1000).toLocaleDateString("en-CA", {
    timeZone: "America/New_York",
  });
}

// First and last ET calendar days of the month containing `day` (YYYY-MM-DD).
export function monthBounds(day: string): { start: string; end: string } {
  const [y, m] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${day.slice(0, 7)}-01`, end: `${day.slice(0, 7)}-${String(last).padStart(2, "0")}` };
}

// Last day of the month before the one containing `day`.
export function prevMonthEnd(day: string): string {
  const [y, m] = day.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1, 0));
  return d.toISOString().slice(0, 10);
}
