import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptSecret, decryptSecret } from "@/lib/crypto";

const TOKEN_URL = "https://api.ouraring.com/oauth/token";
const API = "https://api.ouraring.com/v2";

type Admin = ReturnType<typeof createAdminClient>;

export async function exchangeOuraCode(code: string, redirectUri: string) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: process.env.OURA_CLIENT_ID!,
      client_secret: process.env.OURA_CLIENT_SECRET!,
    }),
  });
  if (!res.ok) throw new Error(`Oura token exchange failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
}

export async function saveOuraTokens(
  admin: Admin,
  userId: string,
  tokens: { access_token: string; refresh_token: string; expires_in: number }
) {
  await admin.from("oura_tokens").upsert({
    user_id: userId,
    access_token_enc: encryptSecret(tokens.access_token),
    refresh_token_enc: encryptSecret(tokens.refresh_token),
    expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
  });
}

async function getAccessToken(admin: Admin, userId: string): Promise<string | null> {
  const { data: row } = await admin
    .from("oura_tokens")
    .select("access_token_enc, refresh_token_enc, expires_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (!row) return null;

  if (new Date(row.expires_at).getTime() > Date.now() + 60_000) {
    return decryptSecret(row.access_token_enc);
  }

  // Refresh
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: decryptSecret(row.refresh_token_enc),
      client_id: process.env.OURA_CLIENT_ID!,
      client_secret: process.env.OURA_CLIENT_SECRET!,
    }),
  });
  if (!res.ok) throw new Error(`Oura token refresh failed: ${res.status}`);
  const tokens = (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
  await saveOuraTokens(admin, userId, tokens);
  return tokens.access_token;
}

// Paginated fetch — follows next_token until the full range is returned.
async function ouraGetAll(token: string, path: string, params: Record<string, string>) {
  const data: Record<string, unknown>[] = [];
  let nextToken: string | undefined;
  do {
    const qs = new URLSearchParams({ ...params, ...(nextToken ? { next_token: nextToken } : {}) });
    const res = await fetch(`${API}${path}?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`Oura ${path} failed: ${res.status}`);
    const json = (await res.json()) as { data: Record<string, unknown>[]; next_token?: string };
    data.push(...json.data);
    nextToken = json.next_token ?? undefined;
  } while (nextToken);
  return { data };
}

// Pull the last N days of readiness / sleep into oura_daily. Large N (e.g.
// 3650) performs a full-history backfill — pagination handles the volume.
export async function syncOura(admin: Admin, userId: string, days = 7) {
  const token = await getAccessToken(admin, userId);
  if (!token) return { skipped: "Oura not connected" };

  const end = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const start = new Date(Date.now() - days * 86400000).toLocaleDateString("en-CA", {
    timeZone: "America/New_York",
  });
  const range = { start_date: start, end_date: end };

  const [readiness, sleepDaily, sleepDetail] = await Promise.all([
    ouraGetAll(token, "/usercollection/daily_readiness", range),
    ouraGetAll(token, "/usercollection/daily_sleep", range),
    ouraGetAll(token, "/usercollection/sleep", range),
  ]);

  const byDay = new Map<string, Record<string, unknown>>();
  const day = (r: Record<string, unknown>) => String(r.day);
  for (const r of readiness.data) {
    byDay.set(day(r), { ...byDay.get(day(r)), readiness: r.score });
  }
  for (const r of sleepDaily.data) {
    byDay.set(day(r), { ...byDay.get(day(r)), sleep_score: r.score });
  }
  for (const r of sleepDetail.data) {
    // long sleep sessions carry HRV / RHR / duration
    if (r.type !== "long_sleep") continue;
    byDay.set(day(r), {
      ...byDay.get(day(r)),
      hrv: r.average_hrv ?? null,
      resting_hr: r.lowest_heart_rate ?? null,
      total_sleep_hours:
        typeof r.total_sleep_duration === "number"
          ? Number((r.total_sleep_duration / 3600).toFixed(2))
          : null,
    });
  }

  // Bulk upsert in chunks (full-history backfills can be years of rows)
  const rows = [...byDay.entries()].map(([date, vals]) => ({
    user_id: userId,
    date,
    ...vals,
  }));
  let upserted = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const { error } = await admin
      .from("oura_daily")
      .upsert(chunk, { onConflict: "user_id,date" });
    if (error) throw new Error(`oura_daily upsert failed: ${error.message}`);
    upserted += chunk.length;
  }
  return { ok: true, days: upserted };
}
