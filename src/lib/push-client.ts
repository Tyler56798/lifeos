// Browser-side Web Push plumbing shared by the bell toggle and the silent
// reconcile that runs on every app open.
//
// Why the reconcile exists (2026-09-04): iOS Safari / Chrome rotate or drop a
// push subscription every day or two. The old toggle only *read*
// pushManager.getSubscription(), so a dropped subscription showed as "off"
// until the owner tapped it again. Now: permission granted + no subscription
// → re-subscribe silently; subscription present → re-POST it so the server
// row can never drift. Turning push off explicitly sets an opt-out flag so the
// reconcile leaves that device alone.

const OPT_OUT_KEY = "lifeos.push.optout";
const LAST_RECONCILE_KEY = "lifeos.push.reconciled_at";
const RECONCILE_EVERY_MS = 10 * 60 * 1000;

export type PushState = "unsupported" | "off" | "on" | "denied";

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function pushOptedOut(): boolean {
  try {
    return localStorage.getItem(OPT_OUT_KEY) === "1";
  } catch {
    return false;
  }
}

export function setPushOptOut(optOut: boolean) {
  try {
    if (optOut) localStorage.setItem(OPT_OUT_KEY, "1");
    else localStorage.removeItem(OPT_OUT_KEY);
  } catch {
    /* private mode etc. */
  }
}

function b64ToUint8(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const existing = sub.options?.applicationServerKey;
  if (!existing) return true; // browser doesn't expose it; assume current
  const a = new Uint8Array(existing);
  if (a.length !== key.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== key[i]) return false;
  return true;
}

async function postSubscription(sub: PushSubscription): Promise<boolean> {
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sub.toJSON()),
  });
  return res.ok;
}

// interactive=true: the owner tapped the button (may prompt for permission).
// interactive=false: silent reconcile — never prompts, never overrides opt-out.
export async function ensurePushSubscription(opts: { interactive: boolean }): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (!opts.interactive) {
    if (pushOptedOut() || Notification.permission !== "granted") return "off";
  } else if (Notification.permission !== "granted") {
    const p = await Notification.requestPermission();
    if (p !== "granted") return p === "denied" ? "denied" : "off";
  }

  const keyRes = await fetch("/api/push/subscribe");
  if (!keyRes.ok) return "off"; // demo user / signed out: nothing to do
  const { publicKey } = (await keyRes.json()) as { publicKey: string };
  const key = b64ToUint8(publicKey);

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch (err) {
      // A stale subscription bound to an old key: drop it and retry once.
      if ((err as { name?: string }).name === "InvalidStateError") {
        const stale = await reg.pushManager.getSubscription();
        await stale?.unsubscribe().catch(() => {});
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      } else {
        throw err;
      }
    }
  }
  const ok = await postSubscription(sub);
  if (ok) setPushOptOut(false);
  return ok ? "on" : "off";
}

export async function disablePush(): Promise<void> {
  setPushOptOut(true);
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await fetch("/api/push/subscribe", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

// Current state without side effects (for the toggle's initial render).
export async function readPushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  return sub && !pushOptedOut() ? "on" : "off";
}

// Silent reconcile, throttled per device. Safe to call on every page load
// and on every return to the foreground.
export async function reconcilePushSilently(): Promise<void> {
  if (!pushSupported()) return;
  if (pushOptedOut() || Notification.permission !== "granted") return;
  try {
    const last = Number(localStorage.getItem(LAST_RECONCILE_KEY) ?? 0);
    if (Date.now() - last < RECONCILE_EVERY_MS) return;
  } catch {
    /* ignore */
  }
  try {
    const state = await ensurePushSubscription({ interactive: false });
    if (state === "on") {
      try {
        localStorage.setItem(LAST_RECONCILE_KEY, String(Date.now()));
      } catch {
        /* ignore */
      }
    }
  } catch (err) {
    console.error("[push] reconcile failed:", err);
  }
}
