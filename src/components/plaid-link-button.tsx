"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { usePlaidLink } from "react-plaid-link";

export function PlaidLinkButton() {
  const router = useRouter();
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSuccess = useCallback(
    async (publicToken: string, metadata: { institution?: { name?: string } | null }) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/plaid/exchange", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            public_token: publicToken,
            institution: metadata.institution?.name ?? null,
          }),
        });
        const data = await res.json();
        if (!res.ok) setError(data.error ?? "Exchange failed");
        else router.refresh();
      } catch {
        setError("Exchange request failed");
      } finally {
        setBusy(false);
        setLinkToken(null);
      }
    },
    [router]
  );

  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess,
    onExit: () => setLinkToken(null),
  });

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/plaid/link-token", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not start Plaid Link");
        return;
      }
      setLinkToken(data.link_token);
    } catch {
      setError("Could not start Plaid Link");
    } finally {
      setBusy(false);
    }
  }

  // Open the widget once the token is set and Link is ready
  useEffect(() => {
    if (linkToken && ready) open();
  }, [linkToken, ready, open]);

  return (
    <div className="flex items-center gap-3">
      <button
        onClick={start}
        disabled={busy}
        className="rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        {busy ? "Opening…" : "+ Connect bank"}
      </button>
      {error && <span className="text-xs text-red-400">{error}</span>}
    </div>
  );
}

export function SyncButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function sync() {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/plaid/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) setNote(data.error ?? "Sync failed");
      else {
        const errs = (data.results ?? []).filter((r: { error?: string }) => r.error);
        setNote(errs.length ? `Some failed: ${errs.map((e: { institution?: string }) => e.institution).join(", ")}` : "Synced");
        router.refresh();
      }
    } catch {
      setNote("Sync failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={sync}
        disabled={busy}
        className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 transition-colors hover:border-neutral-500 disabled:opacity-40"
      >
        {busy ? "Syncing…" : "Sync"}
      </button>
      {note && <span className="text-xs text-neutral-500">{note}</span>}
    </div>
  );
}
