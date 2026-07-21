// Applies supabase/migrations/*.sql in order, tracking applied files in _migrations.
// Requires SUPABASE_DB_URL in .env.local (Supabase Dashboard → Connect → Session pooler URI).
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

function loadEnvLocal() {
  const path = join(process.cwd(), ".env.local");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

loadEnvLocal();

const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error(
    "SUPABASE_DB_URL is not set. Add it to .env.local — Supabase Dashboard → Connect → Session pooler URI (includes your DB password)."
  );
  process.exit(1);
}

const client = new pg.Client({
  connectionString: url,
  ssl: { rejectUnauthorized: false },
});

try {
  await client.connect();
  await client.query(
    "create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())"
  );
  // Never expose the tracking table through the API roles (Supabase advisor:
  // rls_disabled_in_public). The runner connects as postgres and bypasses RLS.
  await client.query(
    "alter table _migrations enable row level security; revoke all on _migrations from anon, authenticated;"
  );

  const dir = join(process.cwd(), "supabase", "migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const { rows } = await client.query("select name from _migrations");
  const applied = new Set(rows.map((r) => r.name));

  for (const file of files) {
    if (applied.has(file)) {
      console.log(`skip    ${file} (already applied)`);
      continue;
    }
    const sql = readFileSync(join(dir, file), "utf8");
    console.log(`apply   ${file} ...`);
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into _migrations (name) values ($1)", [file]);
      await client.query("commit");
      console.log(`done    ${file}`);
    } catch (err) {
      await client.query("rollback");
      console.error(`FAILED  ${file}: ${err.message}`);
      process.exit(1);
    }
  }
  console.log("All migrations applied.");
} finally {
  await client.end();
}
