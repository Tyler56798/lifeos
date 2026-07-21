"use client";

import { useEffect } from "react";

// Privacy mode v5: no blur anywhere. Every element marked .priv gets its
// digits replaced with random ones — "$65,083.64" becomes "$27,491.35" —
// keeping currency symbols, commas, and decimals so the page reads naturally.
// Originals are stashed in data-priv-real and restored on toggle-off. A
// MutationObserver re-masks values that server refreshes swap in.

function fakeDigits(s: string): string {
  return s.replace(/\d+/g, (run, offset: number) => {
    // cents/decimals keep their exact length (".64" → ".28", never ".3")
    if (offset > 0 && s[offset - 1] === ".") {
      let out = "";
      for (let i = 0; i < run.length; i++) out += String(Math.floor(Math.random() * 10));
      return out;
    }
    // year-looking runs stay plausible (2026 → 2028, not 7391)
    if (run.length === 4 && run.startsWith("20")) {
      return "20" + String(2 + Math.floor(Math.random() * 8)) + String(Math.floor(Math.random() * 10));
    }
    // day-of-month-looking runs stay on the calendar ("March 10" → "March 22", never "March 95")
    if (run.length <= 2 && Number(run) <= 31) {
      return String(1 + Math.floor(Math.random() * 28));
    }
    let out = "";
    for (let i = 0; i < run.length; i++) {
      out += i === 0 && run.length > 1 ? String(1 + Math.floor(Math.random() * 9)) : String(Math.floor(Math.random() * 10));
    }
    return out;
  });
}

export function PrivacyMasker() {
  useEffect(() => {
    let applying = false;

    const apply = () => {
      applying = true;
      const on = document.documentElement.dataset.privacy === "on";
      document.querySelectorAll<HTMLElement>(".priv").forEach((el) => {
        const cur = el.textContent ?? "";
        if (on) {
          // First mask, or React swapped fresh real text in underneath us
          if (el.dataset.privFake == null || cur !== el.dataset.privFake) {
            el.dataset.privReal = cur;
            el.dataset.privFake = fakeDigits(cur);
            el.textContent = el.dataset.privFake;
            el.setAttribute("data-priv-masked", "1");
          }
        } else if (el.dataset.privReal != null) {
          if (cur === el.dataset.privFake) el.textContent = el.dataset.privReal;
          delete el.dataset.privReal;
          delete el.dataset.privFake;
          el.removeAttribute("data-priv-masked");
        }
      });
      applying = false;
    };

    apply();
    window.addEventListener("lifeos-privacy", apply);

    // Server refreshes (router.refresh after a sync/log) swap in fresh real
    // text — re-mask as soon as anything under body changes.
    const mo = new MutationObserver(() => {
      if (applying) return;
      if (document.documentElement.dataset.privacy !== "on") return;
      const stale = [...document.querySelectorAll<HTMLElement>(".priv")].some(
        (el) => !el.hasAttribute("data-priv-masked") || el.textContent !== el.dataset.privFake
      );
      if (stale) apply();
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });

    return () => {
      window.removeEventListener("lifeos-privacy", apply);
      mo.disconnect();
    };
  }, []);

  return null;
}
