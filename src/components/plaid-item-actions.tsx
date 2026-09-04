"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { usePlaidLink } from "react-plaid-link";

// Per-institution controls on the finance page: Reconnect (Plaid update
// mode — fixes "login required" without losing the item) and Remove
// (disconnect; re-add with "+ Connect bank"). 2026-09-04, Vanguard.
export function PlaidItemActions({
  id,
  name,
  error,
}: {
  id: string;
  name: string;
  error: string | null;
}) {
  const router = useRouter();
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [busy, setBusy] = useState<"relink" | "remove" | "sync" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const onSuccess = useCallback(async () => {
    setLinkToken(null);
    setBusy("sync");
    setNote("Reconnected — syncing…");
    try {
      const res = await fetch("/api/plaid/item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      const failed = (data.results ?? []).find((r: { error?: string }) => r.error);
      setNote(failed ? `Still failing: ${failed.error}` : "Reconnected and synced");
      router.refresh();
    } catch {
      setNote("Reconnected, but the sync request failed — try Sync");
    } finally {
      setBusy(null);
    }
  }, [id, router]);

  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess,
    onExit: () => {
      setLinkToken(null);
      setBusy(null);
    },
  });

  useEffect(() => {
    if (linkToken && ready) open();
  }, [linkToken, ready, open]);

  async function relink() {
    setBusy("relink");
    setNote(null);
    try {
      const res = await fetch("/api/plaid/relink", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNote(data.error ?? "Could not start reconnect");
        setBusy(null);
        return;
      }
      setLinkToken(data.link_token);
    } catch {
      setNote("Could not start reconnect");
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("remove");
    setNote(null);
    try {
      const res = await fetch("/api/plaid/item", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (!res.ok) setNote(data.error ?? "Remove failed");
      else {
        setNote(`${name} removed — use “+ Connect bank” to add it again`);
        router.refresh();
      }
    } catch {
      setNote("Remove failed");
    } finally {
      setBusy(null);
      setConfirmRemove(false);
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {error && (
        <span className="text-[11px]" style={{ color: "#d64848" }} title={error}>
          {/login|credential|ITEM_LOGIN/i.test(error) ? "login required" : "sync failing"}
        </span>
      )}
      <button
        onClick={relink}
        disabled={busy !== null}
        className="rounded-md border px-2 py-0.5 text-[11px] disabled:opacity-40"
        style={{ borderColor: error ? "#ee5f33" : "#d9d9d9", color: error ? "#ee5f33" : "#3c4043" }}
      >
        {busy === "relink" ? "Opening…" : busy === "sync" ? "Syncing…" : "Reconnect"}
      </button>
      {confirmRemove ? (
        <>
          <button
            onClick={remove}
            disabled={busy !== null}
            className="rounded-md px-2 py-0.5 text-[11px] font-medium text-white disabled:opacity-40"
            style={{ background: "#d64848" }}
          >
            {busy === "remove" ? "Removing…" : `Yes, remove ${name}`}
          </button>
          <button
            onClick={() => setConfirmRemove(false)}
            className="px-1 text-[11px]"
            style={{ color: "#6b7075" }}
          >
            cancel
          </button>
        </>
      ) : (
        <button
          onClick={() => setConfirmRemove(true)}
          disabled={busy !== null}
          className="rounded-md border px-2 py-0.5 text-[11px] disabled:opacity-40"
          style={{ borderColor: "#d9d9d9", color: "#6b7075" }}
          title="Disconnect this institution; its balances leave net worth until you connect it again"
        >
          Remove
        </button>
      )}
      {note && (
        <span className="text-[11px]" style={{ color: "#6b7075" }}>
          {note}
        </span>
      )}
    </span>
  );
}
