import "server-only";
import { createClient } from "@/lib/supabase/server";

// The app has exactly two identities: the owner, and a shared read/write demo
// account (fake data, RLS-isolated) that the class-demo button signs into.

function ownerEmail() {
  return process.env.ALLOWED_EMAIL?.toLowerCase();
}
function demoEmail() {
  return process.env.DEMO_EMAIL?.toLowerCase();
}

export function isDemoEmail(email: string | undefined | null): boolean {
  const demo = demoEmail();
  return !!demo && !!email && email.toLowerCase() === demo;
}

/** Owner OR demo — data routes; every query scopes by user.id so the demo
 *  account can click around freely without touching real rows. */
export async function getOwner() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const email = user?.email?.toLowerCase();
  if (!user || !email) return null;
  if (email === ownerEmail() || isDemoEmail(email)) return user;
  return null;
}

/** Strictly the owner — integrations and anything that costs money
 *  (Plaid, Oura, Claude vision/chat, push). */
export async function getRealOwner() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const allowed = ownerEmail();
  if (!user || !allowed || user.email?.toLowerCase() !== allowed) return null;
  return user;
}
