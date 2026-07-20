"use client";

import { useEffect, useState } from "react";

function b64ToUint8(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

type State = "unsupported" | "off" | "on" | "busy" | "denied";

// Lives in the bell dropdown: enables/disables Web Push on this device.
export function PushToggle() {
  const [state, setState] = useState<State>("busy");

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
        setState("unsupported");
        return;
      }
      if (Notification.permission === "denied") {
        setState("denied");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  async function enable() {
    setState("busy");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const { publicKey } = await fetch("/api/push/subscribe").then((r) => r.json());
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64ToUint8(publicKey),
      });
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      setState(res.ok ? "on" : "off");
    } catch {
      setState("off");
    }
  }

  async function disable() {
    setState("busy");
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      setState("off");
    } catch {
      setState("on");
    }
  }

  if (state === "unsupported") {
    return (
      <p className="text-xs" style={{ color: "#6b7075" }}>
        Push isn&apos;t available in this browser. On iPhone, add LifeOS to the Home Screen first.
      </p>
    );
  }
  if (state === "denied") {
    return (
      <p className="text-xs" style={{ color: "#6b7075" }}>
        Notifications are blocked for this site — re-allow them in browser settings.
      </p>
    );
  }
  return (
    <button
      onClick={state === "on" ? disable : enable}
      disabled={state === "busy"}
      className="w-full rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40"
      style={
        state === "on"
          ? { background: "#f4f5f6", color: "#17181a", border: "1px solid #e9e9e9" }
          : { background: "#ee5f33", color: "#fff", border: "1px solid #ee5f33" }
      }
    >
      {state === "busy"
        ? "…"
        : state === "on"
          ? "Push on for this device — tap to turn off"
          : "Enable push nags on this device"}
    </button>
  );
}
