# Plaid → Google Sheets: transactions + live balances (handoff spec for Cursor) — v2

## Goal
My Plaid app feeds two things into my Google Sheet called **Finance**:

1. **Every transaction** → the **Transactions** tab. The **Budget** tab sums categorized transactions into each budget line, lists them under each category, and shows a "Needs a category" queue. *(Same as v1.)*
2. **Current balance of every linked account** (every checking, savings and credit card account) → the **Balances** tab. Refreshed through the day, plus a once-a-day snapshot. *(New in v2.)*

The Balances tab already does this math (it's built; don't change it):

```
  Checking (available balance of accounts with role "Liquid" = SoFi + Capital One checking)
− Set-asides held inside checking (rent fund, utilities fund — I type these)
= Liquid cash
− Credit card balances (every account with role "Credit card")
= Cash position          ← Goal 1: get this ≥ $0
− Vanguard payback still owed ($2,000 borrowed, minus what I've paid back)
= Net usable money       ← Goal 2: pay back the $2,000
```

Two pieces of work:
1. **Google Apps Script web app** bound to the Finance sheet. It receives payloads over HTTPS and writes the tabs. Full code is below; I paste it into the sheet's Apps Script editor.
2. **My Plaid app** (this repo). It sends transaction deltas (as in v1) and now also account balances.

### What changed since v1 (if you already started on v1)
- `doPost` now routes on a `kind` field. The transactions payload is unchanged (`kind` is optional and defaults to `"transactions"`).
- New `"balances"` payload, handler, and app-side job (Part 2B).
- New dropdown value `Vanguard payback` on the Transactions tab, plus a suggestion rule for transfers to Vanguard.
- New optional script property `LIQUID_INSTITUTIONS`.
- After pasting the new code: **Deploy → Manage deployments → Edit → New version**. The `/exec` URL stays the same.

---

## Sheet contracts (already built — do not change them)

### Tab `Transactions` (unchanged from v1 except one new dropdown value)
Row 1 is the header. Data starts on row 2.

| Col | Header | Written by | Value |
|---|---|---|---|
| A | Date | script | Real date value (not text). Plaid `date`. |
| B | Merchant | script | `merchant_name`, falling back to `name` |
| C | Amount | script | Number, **Plaid sign convention**: positive = money out, negative = money in |
| D | Budget category | **me only** | Dropdown. Script must NEVER write this column. |
| E | Account | script | e.g. `Chase Freedom ••1234` |
| F | Plaid category | script | `personal_finance_category.detailed` (or primary) |
| G | Suggested | script | Suggested budget category (one of the dropdown values) |
| H | Pending | script | TRUE/FALSE |
| I | Notes | **me only** | Script must NEVER write this column. |
| J | Transaction ID | script | Plaid `transaction_id`. Unique key for upserts. |
| K | Synced at | script | Timestamp of last write |

Budget category dropdown values (exact strings):
`Rent`, `Student loan`, `Food`, `Gas / Car / Fun`, `Utilities`, `Other`, `Income: Parents`, `Income: Side`, `Transfer / Ignore`, `Vanguard payback`

Rules:
- The script owns A, B, C, E, F, G, H, J, K. I own D and I. Updates rewrite only the script-owned columns, so my categories and notes are never overwritten.
- Uncategorized rows (D blank) are highlighted and show up in the Budget tab's "Needs a category" queue. **Do not auto-fill column D.**
- Transactions I tag `Vanguard payback` are summed into "Paid back" on the Balances tab. They stay out of the budget.
- Budget-tab and Balances-tab formulas reference these exact column letters and the tab name. Don't rename the tab or reorder columns.

### Tab `Balances` (new)
Headers are on row 4. Account rows start on **row 5**.

| Col | Header | Written by | Value |
|---|---|---|---|
| A | Institution | script | e.g. `SoFi`, `Capital One` |
| B | Account | script | Plaid account `name`, falling back to `official_name` |
| C | Mask | script | Last 4, stored as text |
| D | Type | script | `type · subtype`, e.g. `depository · checking`, `credit · credit card` |
| E | Balance | script | `balances.current` (for credit cards this is the amount owed, positive) |
| F | Available | script | `balances.available` (blank if null) |
| G | Limit | script | `balances.limit` (blank if null) |
| H | Role (yours) | **me only** | Dropdown: Liquid, Reserved, Credit card, Savings, Investment, Loan, Ignore. Script must NEVER write this column. |
| I | Suggested role | script | Used when H is blank |
| J | Account ID | script | Plaid `account_id`. Unique key for upserts. |
| K | Updated | script | When the balance was fetched. Turns red if older than 2 days. |

The rest of the tab, on the **same rows**:
- **M:O** holds the net-usable math, my set-asides, and the Vanguard payback log. These are formulas and my own inputs. **Never write there.**
- **R:W** is the daily history, written by the script: Date | Liquid cash | Cards owed | Cash position | Payback owed | Net usable. One row per day, oldest first, from row 5.
- **Named ranges** the script reads to write history: `NET_LIQUID`, `NET_CARDS`, `NET_CASH_POSITION`, `NET_PAYBACK`, `NET_USABLE`.

Rules:
- Upsert by `account_id`. **Never insert or delete rows on this tab.** The right-side blocks share rows with the accounts table, so a row insert or delete would scramble them. To remove an account, rewrite the A:K block (the script's `removeAccounts_` does this).
- **Send every account, unfiltered**: checking, savings, SoFi vaults, every card, Vanguard. The Role column decides what counts. Don't filter app-side.
- How the sheet uses each field: a Liquid account counts its **Available** balance (falling back to Balance); a Credit card counts its **Balance**. So the app must send `current`, `available` and `limit` exactly as Plaid returns them. Numbers or null, never strings, never sign-flipped.
- Suggested role (the script decides this): `credit` → Credit card; `loan` → Loan; `investment` → Investment; depository `checking` at an institution listed in `LIQUID_INSTITUTIONS` (default `sofi,capital one`) → Liquid; any other depository (including SoFi vaults, which Plaid reports as `cash management`) → Savings; anything else → Ignore. My choice in H always wins. *(Changed 2026-12-01: vaults are set-asides — utilities fund, vacation money — never Liquid.)*

---

## Part 1 — Apps Script web app

### Code.gs (paste into Finance sheet → Extensions → Apps Script, replacing the v1 code)

```javascript
/**
 * Finance sheet <- Plaid. Apps Script web app.
 *
 * POST body "kind" picks the handler:
 *   "transactions" (default): { token, added[], modified[], removed[] }  -> Transactions tab
 *   "balances":               { token, kind, as_of, accounts[], removed_account_ids[] }
 *                             -> Balances tab (accounts A:K) + one daily history row (R:W)
 */

// =====================================================================
// Transactions tab
// =====================================================================
const SHEET_NAME = 'Transactions';
const FIRST_DATA_ROW = 2;
const LAST_COL = 11;
const COL = {
  DATE: 1,       // A  script
  MERCHANT: 2,   // B  script
  AMOUNT: 3,     // C  script
  CATEGORY: 4,   // D  Tyler only — never written here
  ACCOUNT: 5,    // E  script
  PLAID_CAT: 6,  // F  script
  SUGGESTED: 7,  // G  script
  PENDING: 8,    // H  script
  NOTES: 9,      // I  Tyler only — never written here
  TXN_ID: 10,    // J  script (unique key)
  SYNCED_AT: 11, // K  script
};

// =====================================================================
// Balances tab
// Accounts table is A:K, header on row 4, data from row 5.
// Columns M:O (net-usable math, set-asides, Vanguard payback) are formulas and
// Tyler's inputs on the SAME rows — never write there, never insert/delete rows.
// =====================================================================
const BAL_SHEET = 'Balances';
const BAL_FIRST_ROW = 5;
const BAL_LAST_COL = 11;
const BAL = {
  INSTITUTION: 1, // A  script
  NAME: 2,        // B  script
  MASK: 3,        // C  script
  TYPE: 4,        // D  script  "type · subtype"
  BALANCE: 5,     // E  script  balances.current (credit card: amount owed)
  AVAILABLE: 6,   // F  script  balances.available
  LIMIT: 7,       // G  script  balances.limit
  ROLE: 8,        // H  Tyler only — never written here (except moving rows in removeAccounts_)
  SUGGESTED: 9,   // I  script  suggested role
  ACCOUNT_ID: 10, // J  script  Plaid account_id (unique key)
  UPDATED: 11,    // K  script
};
// Daily history: R:W, header on row 4, data from row 5, oldest first.
// Date | Liquid cash | Cards owed | Cash position | Payback owed | Net usable
const HIST_COL = 18;
const HIST_WIDTH = 6;
const HIST_FIRST_ROW = 5;
// Named cells on the Balances tab that hold the computed totals.
const NAMES = ['NET_LIQUID', 'NET_CARDS', 'NET_CASH_POSITION', 'NET_PAYBACK', 'NET_USABLE'];

let PARENTS_MATCH_ = null;
let LIQUID_INST_ = null;

function doGet() {
  return json_({ ok: true, service: 'finance-sink' });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return json_({ ok: false, error: 'busy, retry' });
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const expected = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN');
    if (!expected || body.token !== expected) return json_({ ok: false, error: 'unauthorized' });

    const ss = SpreadsheetApp.getActive();
    const kind = body.kind || 'transactions';

    if (kind === 'transactions') {
      const sheet = ss.getSheetByName(SHEET_NAME);
      if (!sheet) return json_({ ok: false, error: 'missing tab ' + SHEET_NAME });
      const result = applySync_(sheet, body.added || [], body.modified || [], body.removed || []);
      return json_(Object.assign({ ok: true, kind: kind }, result));
    }

    if (kind === 'balances') {
      const sheet = ss.getSheetByName(BAL_SHEET);
      if (!sheet) return json_({ ok: false, error: 'missing tab ' + BAL_SHEET });
      const result = applyBalances_(sheet, body.accounts || [], body.as_of, {
        removedIds: body.removed_account_ids || [],
        snapshot: true,
      });
      return json_(Object.assign({ ok: true, kind: kind }, result));
    }

    return json_({ ok: false, error: 'unknown kind ' + kind });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.stack) || err) });
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------
function applySync_(sheet, added, modified, removed) {
  const now = new Date();
  const index = buildIndex_(sheet); // transaction_id -> row number
  const appendById = {};
  let updated = 0;

  added.concat(modified).forEach(function (t) {
    if (!t || !t.transaction_id) return;
    let row = index[t.transaction_id];

    // Pending -> posted: Plaid sends the posted transaction with pending_transaction_id.
    // Reuse the pending row so my category and notes carry over.
    if (!row && t.pending_transaction_id && index[t.pending_transaction_id]) {
      row = index[t.pending_transaction_id];
      delete index[t.pending_transaction_id];
      index[t.transaction_id] = row;
    }

    if (row) {
      writeOwned_(sheet, row, [t], now);
      updated++;
    } else {
      appendById[t.transaction_id] = t; // last version in the payload wins
    }
  });

  const toAppend = Object.keys(appendById).map(function (k) { return appendById[k]; });
  if (toAppend.length) {
    const start = Math.max(sheet.getLastRow(), FIRST_DATA_ROW - 1) + 1;
    const overflow = start + toAppend.length - 1 - sheet.getMaxRows();
    if (overflow > 0) sheet.insertRowsAfter(sheet.getMaxRows(), overflow);
    writeOwned_(sheet, start, toAppend, now);

    // Make sure new rows get the category dropdown.
    const rule = sheet.getRange(FIRST_DATA_ROW, COL.CATEGORY).getDataValidation();
    if (rule) sheet.getRange(start, COL.CATEGORY, toAppend.length, 1).setDataValidation(rule);
  }

  // Delete removed rows bottom-up so row numbers stay valid.
  const rowsToDelete = removed
    .map(function (r) { return index[(r && r.transaction_id) || r]; })
    .filter(function (r) { return r && r >= FIRST_DATA_ROW; })
    .sort(function (a, b) { return b - a; });
  rowsToDelete.forEach(function (r) { sheet.deleteRow(r); });

  // Newest first.
  const last = sheet.getLastRow();
  if (last > FIRST_DATA_ROW) {
    sheet.getRange(FIRST_DATA_ROW, 1, last - FIRST_DATA_ROW + 1, LAST_COL)
      .sort([{ column: COL.DATE, ascending: false }]);
  }

  return { added: toAppend.length, updated: updated, removed: rowsToDelete.length };
}

// Writes only script-owned columns (A:C, E:H, J:K). Never touches D or I.
function writeOwned_(sheet, startRow, txns, now) {
  const n = txns.length;
  const ac = [], eh = [], jk = [];
  txns.forEach(function (t) {
    ac.push([toDate_(t.date), merchant_(t), Number(t.amount)]);
    eh.push([account_(t), t.pfc_detailed || t.pfc_primary || '', suggest_(t), t.pending === true]);
    jk.push([String(t.transaction_id), now]);
  });
  sheet.getRange(startRow, COL.DATE, n, 3).setValues(ac);     // A:C
  sheet.getRange(startRow, COL.ACCOUNT, n, 4).setValues(eh);  // E:H
  sheet.getRange(startRow, COL.TXN_ID, n, 2).setValues(jk);   // J:K
}

function buildIndex_(sheet) {
  const index = {};
  const last = sheet.getLastRow();
  if (last < FIRST_DATA_ROW) return index;
  const ids = sheet.getRange(FIRST_DATA_ROW, COL.TXN_ID, last - FIRST_DATA_ROW + 1, 1).getValues();
  ids.forEach(function (r, i) { if (r[0]) index[String(r[0])] = FIRST_DATA_ROW + i; });
  return index;
}

// "YYYY-MM-DD" -> real Date in the script time zone (America/New_York), so SUMIFS by date works.
function toDate_(s) {
  const p = String(s).split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

function merchant_(t) {
  return t.merchant_name || t.name || '(unknown)';
}

function account_(t) {
  return (t.account_name || 'Account') + (t.account_mask ? ' ••' + t.account_mask : '');
}

// Suggestion only. I confirm by setting column D.
function suggest_(t) {
  if (PARENTS_MATCH_ === null) {
    PARENTS_MATCH_ = (PropertiesService.getScriptProperties().getProperty('PARENTS_MATCH') || '').toLowerCase();
  }
  const p = String(t.pfc_primary || '').toUpperCase();
  const d = String(t.pfc_detailed || '').toUpperCase();
  const text = (String(t.name || '') + ' ' + String(t.merchant_name || '')).toLowerCase();

  if (d === 'RENT_AND_UTILITIES_RENT') return 'Rent';
  if (p === 'RENT_AND_UTILITIES') return 'Utilities';
  if (d === 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT') return 'Student loan';
  if (p === 'LOAN_PAYMENTS') return 'Transfer / Ignore'; // credit card payments etc.
  // Money moved to Vanguard counts toward the $2,000 payback once I tag it (Balances tab sums it).
  if (p === 'TRANSFER_OUT' && text.indexOf('vanguard') !== -1) return 'Vanguard payback';
  if (d === 'TRANSFER_IN_ACCOUNT_TRANSFER' || d === 'TRANSFER_OUT_ACCOUNT_TRANSFER') return 'Transfer / Ignore';
  if (p === 'TRANSFER_IN') {
    if (PARENTS_MATCH_ && text.indexOf(PARENTS_MATCH_) !== -1) return 'Income: Parents';
    return 'Income: Side';
  }
  if (p === 'INCOME') return 'Income: Side';
  if (p === 'FOOD_AND_DRINK') return 'Food';
  if (['TRANSPORTATION', 'TRAVEL', 'ENTERTAINMENT', 'GENERAL_MERCHANDISE', 'PERSONAL_CARE'].indexOf(p) !== -1) {
    return 'Gas / Car / Fun';
  }
  return 'Other';
}

// ---------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------
function applyBalances_(sheet, accounts, asOf, opts) {
  opts = opts || {};
  let stamp = asOf ? new Date(asOf) : new Date();
  if (isNaN(stamp.getTime())) stamp = new Date();

  const removedCount = (opts.removedIds && opts.removedIds.length)
    ? removeAccounts_(sheet, opts.removedIds) : 0;

  const idx = buildBalIndex_(sheet);
  const seen = {};
  let updated = 0, added = 0;
  let next = idx.lastRow + 1;

  accounts.forEach(function (a) {
    if (!a || !a.account_id || seen[a.account_id]) return;
    seen[a.account_id] = true;
    const row = idx.map[String(a.account_id)];
    if (row) {
      writeAccount_(sheet, row, a, stamp);
      updated++;
    } else {
      if (next > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), next - sheet.getMaxRows());
      writeAccount_(sheet, next, a, stamp);
      const rule = sheet.getRange(BAL_FIRST_ROW, BAL.ROLE).getDataValidation();
      if (rule) sheet.getRange(next, BAL.ROLE).setDataValidation(rule);
      next++;
      added++;
    }
  });

  let snapshot = null;
  if (opts.snapshot !== false) {
    SpreadsheetApp.flush(); // let the net-usable formulas recalculate before reading them
    snapshot = writeSnapshot_(sheet, stamp);
  }
  return { accounts_added: added, accounts_updated: updated, accounts_removed: removedCount, snapshot: snapshot };
}

// Writes A:G and I:K for one account row. Never touches H (Tyler's Role).
function writeAccount_(sheet, row, a, stamp) {
  sheet.getRange(row, BAL.MASK).setNumberFormat('@'); // keep leading zeros in masks
  sheet.getRange(row, BAL.INSTITUTION, 1, 7).setValues([[
    a.institution_name || '',
    a.name || a.official_name || 'Account',
    a.mask ? String(a.mask) : '',
    [a.type, a.subtype].filter(Boolean).join(' · '),
    num_(a.current),
    num_(a.available),
    num_(a.limit),
  ]]);
  sheet.getRange(row, BAL.SUGGESTED, 1, 3).setValues([[suggestRole_(a), String(a.account_id), stamp]]);
}

// account_id -> row, plus the last row that holds an account.
// Scans column J only; getLastRow() is useless here because M:W hold content further down.
function buildBalIndex_(sheet) {
  const map = {};
  let lastRow = BAL_FIRST_ROW - 1;
  const n = sheet.getMaxRows() - BAL_FIRST_ROW + 1;
  if (n <= 0) return { map: map, lastRow: lastRow };
  const ids = sheet.getRange(BAL_FIRST_ROW, BAL.ACCOUNT_ID, n, 1).getValues();
  ids.forEach(function (r, i) {
    if (r[0] !== '' && r[0] !== null) {
      map[String(r[0])] = BAL_FIRST_ROW + i;
      lastRow = BAL_FIRST_ROW + i;
    }
  });
  return { map: map, lastRow: lastRow };
}

// Removes accounts by rewriting the A:K block (rows move up, each Role moves with its row).
// Never deleteRow on this tab: it would shift the M:W blocks.
function removeAccounts_(sheet, ids) {
  const drop = {};
  ids.forEach(function (id) { drop[String((id && id.account_id) || id)] = true; });
  const idx = buildBalIndex_(sheet);
  const height = idx.lastRow - BAL_FIRST_ROW + 1;
  if (height <= 0) return 0;
  const range = sheet.getRange(BAL_FIRST_ROW, 1, height, BAL_LAST_COL);
  const rows = range.getValues();
  const keep = rows.filter(function (r) { return !drop[String(r[BAL.ACCOUNT_ID - 1])]; });
  const removed = rows.length - keep.length;
  if (!removed) return 0;
  range.clearContent();
  if (keep.length) sheet.getRange(BAL_FIRST_ROW, 1, keep.length, BAL_LAST_COL).setValues(keep);
  return removed;
}

// One row per calendar day (script time zone). A later run the same day overwrites that day's row.
function writeSnapshot_(sheet, stamp) {
  const ss = sheet.getParent();
  const v = {};
  NAMES.forEach(function (name) {
    const r = ss.getRangeByName(name);
    const x = r ? r.getValue() : '';
    v[name] = (typeof x === 'number' && isFinite(x)) ? x : null;
  });
  const missing = NAMES.filter(function (n) { return v[n] === null; });
  if (missing.length) return { skipped: true, reason: 'not numeric: ' + missing.join(', ') };

  const day = new Date(stamp.getFullYear(), stamp.getMonth(), stamp.getDate());
  const row = [
    day,
    v.NET_LIQUID,
    -v.NET_CARDS,          // stored as a positive amount owed
    v.NET_CASH_POSITION,
    -v.NET_PAYBACK,        // stored as a positive amount owed
    v.NET_USABLE,
  ];

  const n = sheet.getMaxRows() - HIST_FIRST_ROW + 1;
  const dates = sheet.getRange(HIST_FIRST_ROW, HIST_COL, n, 1).getValues();
  let last = HIST_FIRST_ROW - 1;
  dates.forEach(function (r, i) { if (r[0] !== '' && r[0] !== null) last = HIST_FIRST_ROW + i; });

  let target = last + 1;
  if (last >= HIST_FIRST_ROW) {
    const prev = dates[last - HIST_FIRST_ROW][0];
    if (prev instanceof Date && sameDay_(prev, day)) target = last;
  }
  if (target > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), target - sheet.getMaxRows());
  sheet.getRange(target, HIST_COL, 1, HIST_WIDTH).setValues([row]);

  return {
    row: target,
    liquid_cash: row[1], cards_owed: row[2], cash_position: row[3], payback_owed: row[4], net_usable: row[5],
  };
}

// Suggestion only. Tyler's Role (H) wins whenever it's filled in.
function suggestRole_(a) {
  const type = String(a.type || '').toLowerCase();
  const sub = String(a.subtype || '').toLowerCase();
  const inst = String(a.institution_name || '').toLowerCase();
  if (type === 'credit') return 'Credit card';
  if (type === 'loan') return 'Loan';
  if (type === 'investment' || type === 'brokerage') return 'Investment';
  if (type === 'depository') {
    // Only checking is spendable. SoFi vaults (subtype 'cash management') are set-asides
    // (utilities fund, vacation money), so they are suggested as Savings, never Liquid.
    const spendable = sub === 'checking';
    const liquidInst = liquidInstitutions_().some(function (s) { return inst.indexOf(s) !== -1; });
    return (spendable && liquidInst) ? 'Liquid' : 'Savings';
  }
  return 'Ignore';
}

function liquidInstitutions_() {
  if (LIQUID_INST_ === null) {
    const raw = PropertiesService.getScriptProperties().getProperty('LIQUID_INSTITUTIONS') || 'sofi,capital one';
    LIQUID_INST_ = raw.toLowerCase().split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  }
  return LIQUID_INST_;
}

function num_(x) {
  return (x === null || x === undefined || x === '') ? '' : Number(x);
}

function sameDay_(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// =====================================================================
// Manual tests (run from the Apps Script editor)
// =====================================================================
function testInsert() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  Logger.log(applySync_(sheet, [{
    transaction_id: 'test_1', date: '2026-12-02', name: 'TEST Starbucks', merchant_name: 'Starbucks',
    amount: 6.45, pending: false, account_name: 'Test Card', account_mask: '0000',
    pfc_primary: 'FOOD_AND_DRINK', pfc_detailed: 'FOOD_AND_DRINK_COFFEE',
  }], [], []));
}

function testRemove() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  Logger.log(applySync_(sheet, [], [], [{ transaction_id: 'test_1' }]));
}

// Adds two TEST accounts (no history row). Check the Balances tab, then run testBalancesClear.
function testBalances() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(BAL_SHEET);
  Logger.log(applyBalances_(sheet, [
    { account_id: 'test_chk', institution_name: 'SoFi', name: 'TEST Checking', mask: '0001',
      type: 'depository', subtype: 'checking', current: 1500, available: 1450, limit: null },
    { account_id: 'test_cc', institution_name: 'Capital One', name: 'TEST Card', mask: '0002',
      type: 'credit', subtype: 'credit card', current: 600, available: 4400, limit: 5000 },
  ], null, { snapshot: false }));
}

function testBalancesClear() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(BAL_SHEET);
  Logger.log({ removed: removeAccounts_(sheet, ['test_chk', 'test_cc']) });
}
```

### appsscript.json (Project Settings → "Show appsscript.json manifest file") — unchanged

```json
{
  "timeZone": "America/New_York",
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "webapp": { "executeAs": "USER_DEPLOYING", "access": "ANYONE_ANONYMOUS" }
}
```

### Deploy steps (I do these by hand)
1. Finance sheet → **Extensions → Apps Script**. Replace `Code.gs` with the code above. Turn on the manifest and paste `appsscript.json`.
2. **Project Settings → Script properties**:
   - `SYNC_TOKEN` = a long random string (e.g. `openssl rand -hex 32`)
   - `PARENTS_MATCH` (optional) = part of my parents' name as it appears in Zelle descriptions, so those get suggested as `Income: Parents`
   - `LIQUID_INSTITUTIONS` (optional) = comma-separated institution names whose **checking** accounts count as spendable. Default `sofi,capital one`.
3. Run `testInsert`, then `testRemove` (Transactions). Approve permissions the first time.
4. Run `testBalances`. Two TEST accounts appear on the Balances tab and the net-usable numbers move. Then run `testBalancesClear`. Neither test writes a history row.
5. **First deploy:** **Deploy → New deployment → Web app** → Execute as **Me**, Who has access **Anyone** → copy the `/exec` URL. **If v1 is already deployed:** **Deploy → Manage deployments → Edit → Version: New version**. The URL stays the same.

---

## Part 2 — Changes in my Plaid app (this is the Cursor work)

### Environment variables
- `SHEETS_WEBHOOK_URL` — the `/exec` URL from Part 1
- `SHEETS_SYNC_TOKEN` — same value as the script's `SYNC_TOKEN`
- `SYNC_START_DATE` — default `2026-11-01`. On the first transactions sync, only forward transactions dated on or after this.
- `BALANCE_MODE` — `cached` (default) or `realtime`. See 2B.

### Talking to the web app (both jobs)
- POST JSON (`Content-Type: application/json`) to `SHEETS_WEBHOOK_URL`.
- The `/exec` endpoint answers with a **302 redirect**. Follow it. Standard `fetch`, axios and Python `requests` do this by default, turning it into a GET. The final body is JSON. **Treat anything other than `{"ok": true, ...}` as a failure.**
- Both handlers are idempotent (upsert by ID), so retrying is safe.
- **Never log access tokens, the sync token, or the webhook URL.**

### 2A. Transactions job (unchanged from v1)

**First, look at how the app already handles transactions.**
- **If the app already calls `/transactions/sync` and stores results in its own database:** don't call Plaid a second time. Hook into the existing sync. Every time a batch of `added` / `modified` / `removed` is applied, forward the same deltas to the sheet. Also add a one-time backfill command that sends existing stored transactions since `SYNC_START_DATE` as `added`.
- **If it doesn't:** implement `/transactions/sync` per Item with its **own** cursor (e.g. a `sheets_sync_cursor` column per Item). Don't reuse a cursor the app uses for anything else.

Payload:
```json
{
  "token": "<SHEETS_SYNC_TOKEN>",
  "kind": "transactions",
  "added":    [ <Txn>, ... ],
  "modified": [ <Txn>, ... ],
  "removed":  [ { "transaction_id": "..." }, ... ]
}
```
`Txn`:
```json
{
  "transaction_id": "string",
  "pending_transaction_id": "string or null",
  "date": "YYYY-MM-DD",
  "name": "string",
  "merchant_name": "string or null",
  "amount": 12.34,
  "pending": false,
  "account_name": "string",
  "account_mask": "1234",
  "pfc_primary": "FOOD_AND_DRINK",
  "pfc_detailed": "FOOD_AND_DRINK_COFFEE"
}
```
Mapping from Plaid:
- `pfc_primary` / `pfc_detailed` ← `personal_finance_category.primary` / `.detailed`
- `account_name` ← account `official_name || name`; `account_mask` ← account `mask`. Look up by `account_id` in the `accounts` array of the sync response (or `/accounts/get`).
- `amount` ← Plaid `amount`, unchanged (positive = outflow). **Do not flip the sign.**

Per-Item logic:
1. Load the cursor (empty on the first run).
2. Loop `/transactions/sync` with `count: 500` until `has_more` is false. Collect `added`, `modified`, `removed`. If Plaid returns `TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION`, restart the loop from the original cursor.
3. On the first run, drop transactions with `date < SYNC_START_DATE`.
4. POST in chunks of **250** transactions.
5. **Only save the new cursor after every chunk succeeds.** On failure, keep the old cursor so the next run retries.
6. Log counts (added/modified/removed per Item).

### 2B. Balances job (new)

**Where the balances come from.** One call per Item, chosen by `BALANCE_MODE`:

| Mode | Endpoint | Cost | Freshness |
|---|---|---|---|
| `cached` (default) | `/accounts/get` | Free | As of Plaid's last refresh of that Item. Plaid refreshes transactions a handful of times a day, and balances update with it. |
| `realtime` | `/accounts/balance/get` | **Paid, billed per call** (Plaid's Balance product) | Fresh from the bank on every call |

- `/transactions/sync` responses also include an `accounts` array with the same cached balances. When the balances job runs right after a transactions sync, reusing those accounts is fine. Only call `/accounts/get` for an Item that didn't sync in this run.
- **Capital One quirk (realtime only).** Capital One (`ins_128026`) doesn't provide real-time balances for credit cards. For an Item at that institution that holds any non-depository account, `/accounts/balance/get` **requires** `options.min_last_updated_datetime` or it returns `INVALID_FIELD`. Set it to now minus 24h. If the response is `LAST_UPDATED_DATETIME_OUT_OF_RANGE`, fall back to `/accounts/get` for that Item.
- **Never put `realtime` on a frequent schedule** without asking me first. Use it for the manual `--realtime` command only.

**Institution name.** Use what the app saved at Link time (`onSuccess` metadata `institution.name`) if it has it. Otherwise call `/item/get` → `item.institution_id` → `/institutions/get_by_id` (`country_codes: ["US"]`). Both are free. Cache the name per Item.

**Payload** (one POST with every account from every healthy Item):
```json
{
  "token": "<SHEETS_SYNC_TOKEN>",
  "kind": "balances",
  "as_of": "2026-12-01T14:05:00Z",
  "accounts": [
    {
      "account_id": "string",
      "institution_name": "SoFi",
      "name": "string",
      "official_name": "string or null",
      "mask": "1234",
      "type": "depository | credit | loan | investment | other",
      "subtype": "checking | savings | credit card | ...",
      "current": 1500.25,
      "available": 1450.25,
      "limit": null,
      "iso_currency_code": "USD"
    }
  ],
  "removed_account_ids": []
}
```
Mapping: `current` / `available` / `limit` ← the account's `balances.current` / `.available` / `.limit`, unchanged. `as_of` = when the balances were fetched, ISO 8601 UTC. The script uses it for the Updated column and to pick the history day in America/New_York.

**Logic:**
1. For each Item, get its accounts (per `BALANCE_MODE`, or reuse the ones from this run's transactions sync).
2. **If an Item errors** (e.g. `ITEM_LOGIN_REQUIRED`), leave its accounts out of the payload. **Don't send zeros** and don't list them as removed. Log which institution needs re-linking. The sheet keeps the last good values, and their Updated cell turns red after 2 days.
3. `removed_account_ids`: accounts the app sent before that are now gone. That means an Item I deleted, or an account that no longer appears in `/accounts/get` for a **healthy** Item. Keep a small table of account IDs already sent to the sheet to work this out. Usually it's empty.
4. POST once. The response is `{ ok, accounts_added, accounts_updated, accounts_removed, snapshot: { liquid_cash, cards_owed, cash_position, payback_owed, net_usable } }`. Log the counts and the snapshot totals (just numbers, safe to log). On failure, retry on the next run.

**When it runs:**
- **Right after every transactions sync** (same process, after the transactions POST succeeds). That includes runs triggered by Plaid's `SYNC_UPDATES_AVAILABLE` webhook, because Plaid just refreshed the Item and the cached balances are fresh.
- **Hourly from 7:00 to 23:00 America/New_York** in `cached` mode (free).
- Manual command `sync:balances` (e.g. `npm run sync:balances`) with:
  - `--realtime`: use `/accounts/balance/get` for this run only.
  - `--dry-run`: print the payload counts and the per-account table without POSTing.
  - `--list-accounts`: print institution, name, type, subtype, mask, current, available and limit for every account, then exit.

**First thing to do:** run `sync:balances --list-accounts` and show me the output. I need to see how SoFi vaults come through, either as separate accounts or rolled into one Savings account, and confirm every credit card is there.

---

## Part 3 — Acceptance checklist

**Transactions**
1. `--dry-run` prints sensible counts and nothing is written.
2. A real run fills the Transactions tab with real dates and amounts. Uncategorized rows are highlighted, and the Budget tab's "Needs a category (N)" count matches.
3. Running twice in a row creates **no duplicates**.
4. A category I pick in D moves the transaction under that budget line, and the next sync doesn't overwrite it.
5. A pending charge that posts keeps my category (same row, updated).
6. A transaction Plaid removes disappears from the sheet.
7. Refunds reduce that category's Actual. Card payments and transfers between my own accounts are suggested as `Transfer / Ignore`. A transfer to Vanguard is suggested as `Vanguard payback`, and once I tag it, "Paid back" on the Balances tab goes up by that amount.

**Balances**

8. `sync:balances --list-accounts` shows every account at every linked institution. No credit card is missing.
9. A real run writes one row per account in A:K and leaves H blank. Suggested roles: SoFi and Capital One checking → Liquid; cards → Credit card; savings and vaults → Savings; Vanguard → Investment.
10. A second run the same day adds **no new rows**: Updated changes, and today's history row is overwritten, not duplicated.
11. When I set a Role in H (e.g. a rent vault → Reserved), the next run keeps it.
12. The sheet's Net usable money matches my hand math: checking available − set-asides − card balances − Vanguard still owed.
13. The next day adds exactly one new history row in R:W.
14. Break an Item in Sandbox (`/sandbox/item/reset_login`). Its accounts aren't zeroed or removed, the log names the institution, and the other Items still update.
15. A `--realtime` run against a Capital One Item with a credit card doesn't error: `min_last_updated_datetime` is set, or it falls back to cached.
16. Nothing in M:O changes, and nothing in R:W changes except the history row.

## Don'ts
- Don't write Transactions columns D or I, rename tabs, or reorder columns.
- Don't write Balances column H or M:O. Don't insert or delete rows on Balances.
- Don't flip Plaid's amount or balance signs.
- Don't filter accounts app-side. Send them all.
- Don't send zero balances for an Item that errored.
- Don't schedule `/accounts/balance/get` (it's billed per call) without asking me.
- Don't commit the token or webhook URL. Keep them in env vars.
