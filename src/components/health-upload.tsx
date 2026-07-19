"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

export function HealthUpload({ kind, label }: { kind: "blood" | "dexa"; label: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setNote("Uploading + extracting…");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("kind", kind);
      const res = await fetch("/api/health/upload", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) setNote(`Error: ${data.error}`);
      else if (!data.extracted) setNote("Uploaded, but extraction failed — values need manual entry");
      else if (kind === "blood") setNote(`Done — ${data.markers} markers extracted`);
      else setNote(`Done — body fat ${data.body_fat_pct ?? "?"}%`);
      router.refresh();
    } catch {
      setNote("Upload failed");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="flex items-center gap-2">
      <input ref={inputRef} type="file" accept="application/pdf" onChange={onFile} hidden />
      <button
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:border-neutral-500 disabled:opacity-40"
      >
        {busy ? "Working…" : label}
      </button>
      {note && <span className="text-xs text-neutral-500">{note}</span>}
    </div>
  );
}
