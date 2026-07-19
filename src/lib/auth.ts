import "server-only";
import { createClient } from "@/lib/supabase/server";

// Returns the authenticated owner user, or null for anyone else.
export async function getOwner() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const allowed = process.env.ALLOWED_EMAIL?.toLowerCase();
  if (!user || !allowed || user.email?.toLowerCase() !== allowed) return null;
  return user;
}
