"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { IouItem, IouParty } from "@/lib/iou";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const INK = "#17181a";
const SUB = "#6b7075";
const HAIRLINE = "#e9e9e9";
const ACCENT = "#ee5f33";

// One "<Party> owe me" card: every unsettled fronted charge with a Paid
// button. No amount matching — when the money shows up, the owner files the
// inflow as "<Party> payback" (which reduces that month's expenses) and taps
// Paid here (which drops the item and the receivable).
export function IouCard({
  party,
  title,
  total,
  items,
  repayCategory,
}: {
  party: IouParty;
  title: string;
  total: number;
  items: IouItem[];
  repayCategory: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [lastSettled, setLastSettled] = useState<{ id: string; label: string } | null>(null);

  async function post(body: Record<string, unknown>, key: string) {
    setBusy(key);
    try {
      const res = await fetch("/api/iou/settle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await res.text());
      router.refresh();
    } catch (err) {
      console.error("[iou] settle failed", err);
    } finally {
      setBusy(null);
    }
  }

  const byPerson = new Map<string, number>();
  for (const it of items) for (const p of it.people) byPerson.set(p.name, (byPerson.get(p.name) ?? 0) + p.amount);

  return (
    <div className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <p className="text-sm font-semibold" style={{ color: INK }}>
          {title}
        </p>
        <span className="text-lg font-semibold tabular-nums" style={{ color: INK }}>
          {usd.format(total)}
        </span>
      </div>

      {byPerson.size > 0 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {[...byPerson.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([p, amt]) => (
              <span
                key={p}
                className="rounded-full px-2 py-0.5 text-xs tabular-nums"
                style={{ background: "#f1f2f3", color: INK }}
              >
                {p} · {usd.format(amt)}
              </span>
            ))}
        </div>
      )}

      {items.length ? (
        <ul className="space-y-1.5">
          {items.map((t) => (
            <li key={t.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
              <span className="w-14 shrink-0 text-xs" style={{ color: SUB }}>
                {fmtDay(t.date)}
              </span>
              <span className="min-w-0 flex-1 truncate" style={{ color: INK }} title={t.label}>
                {t.label}
                {t.owed < t.amount && (
                  <span className="ml-1.5 text-xs" style={{ color: SUB }}>
                    of {usd.format(t.amount)}
                  </span>
                )}
              </span>
              <span className="shrink-0 tabular-nums" style={{ color: "#3c4043" }}>
                {usd.format(t.owed)}
              </span>
              <button
                onClick={() => {
                  setLastSettled({ id: t.id, label: t.label });
                  void post({ id: t.id }, t.id);
                }}
                disabled={busy !== null}
                title="They paid you back for this one"
                className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-white disabled:opacity-40"
                style={{ background: ACCENT }}
              >
                {busy === t.id ? "…" : "Paid ✓"}
              </button>
              {t.people.length > 1 && (
                <span className="flex w-full flex-wrap gap-1 pl-16">
                  {t.people.map((p) => (
                    <button
                      key={p.name}
                      onClick={() => void post({ id: t.id, person: p.name }, `${t.id}:${p.name}`)}
                      disabled={busy !== null}
                      title={`${p.name} paid their ${usd.format(p.amount)}`}
                      className="rounded-full border px-2 py-0.5 text-[11px] disabled:opacity-40"
                      style={{ borderColor: "#d9d9d9", color: "#3c4043" }}
                    >
                      {busy === `${t.id}:${p.name}` ? "…" : `${p.name} paid ${usd.format(p.amount)}`}
                    </button>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs" style={{ color: SUB }}>
          Nothing outstanding. File a charge as &ldquo;{title}&rdquo; (or split it) in the reviewer to
          list it here.
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: HAIRLINE }}>
        {items.length > 0 && (
          <button
            onClick={() => void post({ party }, `all:${party}`)}
            disabled={busy !== null}
            className="rounded-md border px-2.5 py-1 text-xs disabled:opacity-40"
            style={{ borderColor: "#d9d9d9", color: "#3c4043" }}
          >
            {busy === `all:${party}` ? "…" : `All paid — clear ${usd.format(total)}`}
          </button>
        )}
        {lastSettled && (
          <button
            onClick={() => {
              const id = lastSettled.id;
              setLastSettled(null);
              void post({ id, undo: true }, `undo:${id}`);
            }}
            disabled={busy !== null}
            className="text-xs underline underline-offset-2 disabled:opacity-40"
            style={{ color: SUB }}
          >
            undo &ldquo;{lastSettled.label}&rdquo;
          </button>
        )}
        <span className="ml-auto text-[11px]" style={{ color: SUB }}>
          their money in → file it as &ldquo;{repayCategory}&rdquo;
        </span>
      </div>
    </div>
  );
}

function fmtDay(d: string) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
