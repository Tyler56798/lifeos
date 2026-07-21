"use client";

import { useEffect, useState } from "react";

// Demo privacy mode: blurs every element marked .priv (all finance numbers).
// State persists in localStorage so it survives navigation.
export function PrivacyToggle() {
  const [on, setOn] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem("lifeos-privacy") === "on";
    setOn(saved);
    document.documentElement.dataset.privacy = saved ? "on" : "off";
    window.dispatchEvent(new Event("lifeos-privacy"));
  }, []);

  function toggle() {
    const next = !on;
    setOn(next);
    localStorage.setItem("lifeos-privacy", next ? "on" : "off");
    document.documentElement.dataset.privacy = next ? "on" : "off";
    window.dispatchEvent(new Event("lifeos-privacy"));
  }

  return (
    <button
      onClick={toggle}
      title={on ? "Show financial numbers" : "Hide financial numbers (demo mode)"}
      className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
      style={
        on
          ? { borderColor: "#ee5f33", color: "#ee5f33", background: "#fdf1ec" }
          : { borderColor: "#d9d9d9", color: "#6b7075" }
      }
    >
      <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        {on ? (
          <>
            <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a13.16 13.16 0 0 1-1.67 2.68" />
            <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 8 10 8a9.74 9.74 0 0 0 5.39-1.61" />
            <path d="m2 2 20 20" />
          </>
        ) : (
          <>
            <path d="M2 12s3-8 10-8 10 8 10 8-3 8-10 8-10-8-10-8z" />
            <circle cx="12" cy="12" r="3" />
          </>
        )}
      </svg>
      {on ? "$ hidden" : "Hide $"}
    </button>
  );
}
