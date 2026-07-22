import { NextResponse } from "next/server";
import { getRealOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { exchangeOuraCode, saveOuraTokens, syncOura } from "@/lib/oura";

export const maxDuration = 300;

// Oura OAuth callback: exchange the code, store encrypted tokens, first sync.
export async function GET(request: Request) {
  const user = await getRealOwner();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const err = url.searchParams.get("error");
  if (err || !code) {
    return NextResponse.redirect(new URL(`/health?oura=${err ?? "missing_code"}`, request.url));
  }

  try {
    const tokens = await exchangeOuraCode(code, `${url.origin}/api/oura/callback`);
    const admin = createAdminClient();
    await saveOuraTokens(admin, user.id, tokens);
    await syncOura(admin, user.id, 3650); // first pull: entire ring history
    return NextResponse.redirect(new URL("/health?oura=connected", request.url));
  } catch (e) {
    console.error("Oura callback failed:", e);
    return NextResponse.redirect(new URL("/health?oura=failed", request.url));
  }
}
