import "server-only";
import webpush from "web-push";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  // Same tag replaces the previous notification instead of stacking.
  tag?: string;
};

let configured = false;
function ensureConfigured(): boolean {
  if (configured) return true;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  webpush.setVapidDetails("mailto:" + (process.env.ALLOWED_EMAIL ?? "owner@example.com"), pub, priv);
  configured = true;
  return true;
}

// Send to every subscription this user has; prune ones the push service rejects.
export async function sendPush(
  admin: Admin,
  userId: string,
  payload: PushPayload
): Promise<{ sent: number; pruned: number }> {
  if (!ensureConfigured()) return { sent: 0, pruned: 0 };

  const { data: subs } = await admin
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", userId);
  if (!subs?.length) return { sent: 0, pruned: 0 };

  let sent = 0;
  let pruned = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        { TTL: 3600 }
      );
      sent++;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await admin.from("push_subscriptions").delete().eq("id", sub.id);
        pruned++;
      }
    }
  }
  return { sent, pruned };
}
