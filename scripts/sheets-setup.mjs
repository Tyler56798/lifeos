// One-time setup helpers for the Plaid -> Google Sheets sync. Writes to
// .env.local; never prints secrets.
//
//   npm run sheets:token            create SHEETS_SYNC_TOKEN, copy it to the clipboard
//   npm run sheets:url -- <URL>     save the Apps Script /exec URL as SHEETS_WEBHOOK_URL
import { randomBytes } from "node:crypto";
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const envPath = join(process.cwd(), ".env.local");
if (!existsSync(envPath)) {
  console.error("Run this from the LifeOS folder (no .env.local here).");
  process.exit(1);
}

function setVar(name, value) {
  let text = readFileSync(envPath, "utf8");
  const line = `${name}=${value}`;
  const re = new RegExp(`^${name}=.*$`, "m");
  text = re.test(text) ? text.replace(re, line) : `${text.replace(/\s*$/, "")}\n${line}\n`;
  writeFileSync(envPath, text);
}

const [cmd, arg] = process.argv.slice(2);

if (cmd === "token") {
  const token = randomBytes(32).toString("hex");
  setVar("SHEETS_SYNC_TOKEN", token);
  setVar("SYNC_START_DATE", "2026-11-01");
  execSync("clip", { input: token });
  console.log("Done. A new sync token is saved in .env.local and copied to your clipboard.");
  console.log("Now paste it (Ctrl+V) as the value of the SYNC_TOKEN script property in Apps Script.");
} else if (cmd === "url") {
  const url = (arg ?? "").trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
    console.error("That doesn't look like the web app URL. It should start with");
    console.error("https://script.google.com/macros/s/ and end with /exec");
    process.exit(1);
  }
  setVar("SHEETS_WEBHOOK_URL", url);
  console.log("Done. The web app URL is saved in .env.local.");
} else {
  console.error("Usage: npm run sheets:token  |  npm run sheets:url -- <URL>");
  process.exit(1);
}
