"use client";

import { useEffect, useState } from "react";

// Reactive privacy-mode state for client components (charts swap to dummy
// data). PrivacyToggle dispatches "lifeos-privacy" on every change.
export function usePrivacy(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => setOn(document.documentElement.dataset.privacy === "on");
    read();
    window.addEventListener("lifeos-privacy", read);
    return () => window.removeEventListener("lifeos-privacy", read);
  }, []);
  return on;
}
