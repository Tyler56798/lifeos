// Manual Plaid -> Google Sheets jobs. Calls the app's /api/sheets/run route
// with CRON_SECRET from .env.local, so it needs the app running:
//   local (default): `npm run dev` in another terminal
//   prod:            add --prod
//
//   npm run sync:balances -- --list-accounts   print every Plaid account, write nothing
//   npm run sync:balances -- --dry-run         build the payloads, write nothing
//   npm run sync:balances                      push balances (+ queued transactions)
//   npm run sync:balances -- --realtime        same, with Plaid's BILLED realtime call
//   npm run sync:sheet-backfill [-- --dry-run] [-- --since=2026-11-01]
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const envPath = join(process.cwd(), ".env.local");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const [job, ...args] = process.argv.slice(2);
const has = (f) => args.includes(f);
const since = args.find((a) => a.startsWith("--since="))?.split("=")[1];
const base = has("--prod") ? "https://lifeos-five-sigma.vercel.app" : process.env.SHEETS_CLI_BASE_URL || "http://localhost:3000";
if (!process.env.CRON_SECRET) {
  console.error("CRON_SECRET missing from .env.local");
  process.exit(1);
}

const q = new URLSearchParams({ job });
if (has("--dry-run")) q.set("dry", "1");
if (has("--list-accounts")) q.set("list", "1");
if (has("--realtime")) q.set("realtime", "1");
if (since) q.set("since", since);

let res;
try {
  res = await fetch(`${base}/api/sheets/run?${q}`, {
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    signal: AbortSignal.timeout(300_000),
  });
} catch (err) {
  console.error(`Could not reach ${base} (is \`npm run dev\` running?): ${err.cause?.code ?? err.message}`);
  process.exit(1);
}
const body = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
if (!body.ok) {
  console.error("Failed:", body.error);
  process.exit(1);
}
const r = body.result;

const money = (x) => (x === null || x === undefined ? "" : Number(x).toFixed(2));
const printAccounts = (accts) =>
  console.table(
    accts.map((a) => ({
      institution: a.institution_name,
      name: a.name,
      type: a.type,
      subtype: a.subtype,
      mask: a.mask,
      current: money(a.current),
      available: money(a.available),
      limit: money(a.limit),
    }))
  );

if (job === "balances" && Array.isArray(r.accounts)) {
  console.log(`Mode: ${r.mode}`);
  printAccounts(r.accounts);
} else if (job === "balances" && r.balances?.dry_run) {
  console.log(`Mode: ${r.mode} (dry run, nothing written)`);
  console.log("Queued transaction deltas:", r.transactions ?? "(sheet env not set)");
  printAccounts(r.balances.accounts);
  console.log("removed_account_ids:", r.balances.removed_account_ids);
} else {
  console.log(JSON.stringify(r, null, 2));
}
for (const e of r.errors ?? []) console.warn(`! ${e.institution} left out: ${e.error}`);
