"use client";

import { useEffect, useState } from "react";
import {
  disablePush,
  ensurePushSubscription,
  readPushState,
  type PushState,
} from "@/lib/push-client";

type State = PushState | "busy";

// Lives in the bell dropdown: enables/disables Web Push on this device.
// The silent reconcile in ServiceWorkerRegistrar keeps a granted device
// subscribed; this button is the explicit on/off (off sets an opt-out).
export function PushToggle() {
  const [state, setState] = useState<State>("busy");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    readPushState()
      .then(setState)
      .catch(() => setState("unsupported"));
  }, []);

  async function enable() {
    setState("busy");
    setError(null);
    try {
      setState(await ensurePushSubscription({ interactive: true }));
    } catch (err) {
      console.error("[push] enable failed:", err);
      setError(err instanceof Error ? err.message : "Could not subscribe");
      setState("off");
    }
  }

  async function disable() {
    setState("busy");
    setError(null);
    try {
      await disablePush();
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
    <div>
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
      {state === "on" && (
        <p className="mt-1 text-[11px]" style={{ color: "#9aa0a6" }}>
          Stays on: the app re-subscribes itself every time you open it.
        </p>
      )}
      {error && (
        <p className="mt-1 text-[11px]" style={{ color: "#d64848" }}>
          {error}
        </p>
      )}
    </div>
  );
}
