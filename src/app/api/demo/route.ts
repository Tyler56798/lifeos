import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// One-click class demo: signs the visitor into the shared demo account
// (fake, RLS-isolated data) and drops them on the dashboard.
export async function GET(request: Request) {
  const email = process.env.DEMO_EMAIL;
  const password = process.env.DEMO_PASSWORD;
  if (!email || !password) {
    return NextResponse.json({ error: "Demo is not configured" }, { status: 503 });
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    return NextResponse.json({ error: "Demo sign-in failed" }, { status: 500 });
  }
  return NextResponse.redirect(new URL("/", request.url));
}
