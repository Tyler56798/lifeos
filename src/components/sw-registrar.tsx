"use client";

import { useEffect } from "react";
import { reconcilePushSilently } from "@/lib/push-client";

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then(() => reconcilePushSilently())
      .catch((err) => {
        console.error("Service worker registration failed:", err);
      });
    // iOS home-screen apps resume rather than reload: re-check on foreground.
    const onVisible = () => {
      if (document.visibilityState === "visible") void reconcilePushSilently();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  return null;
}
