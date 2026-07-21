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
