import "server-only";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

// Identities (2026-09-04):
//   owner — everything.
//   demo  — the class-demo account: its own fake rows, no paid integrations.
//   coach — a second real person (app_roles.role = 'coach'). Reads and writes
//           the OWNER's health data only; database policies enforce it
//           (migration 0028) and the middleware fences his pages.

export type Role = "owner" | "demo" | "coach";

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

export type Viewer = {
  user: User;
  role: Role;
  /** Whose data the pages show and the routes write: the owner for owner+coach. */
  subjectId: string;
};

/** Who is signed in and in what role, plus whose data they act on. */
export async function getViewer(): Promise<Viewer | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const email = user?.email?.toLowerCase();
  if (!user || !email) return null;
  if (email === ownerEmail()) return { user, role: "owner", subjectId: user.id };
  if (isDemoEmail(email)) return { user, role: "demo", subjectId: user.id };
  const admin = createAdminClient();
  const { data: roleRow } = await admin
    .from("app_roles")
    .select("role")
    .eq("email", email)
    .maybeSingle();
  if (roleRow?.role === "coach") {
    const { data: ownerId } = await admin.rpc("owner_uid");
    if (typeof ownerId === "string" && ownerId) return { user, role: "coach", subjectId: ownerId };
  }
  return null;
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

export type HealthActor = {
  /** The SUBJECT: whose rows to read/write (owner for owner+coach, demo for demo). */
  id: string;
  /** The signed-in person (differs from id only for the coach). */
  actorId: string;
  email: string;
  role: Role;
};

/** Health routes: owner, demo, or coach. `id` is always the subject so the
 *  existing `user.id` call sites keep writing to the right rows. */
export async function getHealthActor(): Promise<HealthActor | null> {
  const v = await getViewer();
  if (!v) return null;
  return { id: v.subjectId, actorId: v.user.id, email: v.user.email ?? "", role: v.role };
}

/** Health routes that cost money (Claude vision on PDFs, Claude chat): owner
 *  or coach, never the demo account. */
export async function getHealthActorReal(): Promise<HealthActor | null> {
  const a = await getHealthActor();
  return a && a.role !== "demo" ? a : null;
}
