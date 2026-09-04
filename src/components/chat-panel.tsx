"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

// Minimal, safe markdown for assistant replies: headings, bullets, numbered
// lists, **bold**, `code`, paragraphs. No HTML injection — everything is text.
function inline(text: string, key: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**")) return <strong key={`${key}-${i}`}>{p.slice(2, -2)}</strong>;
    if (p.startsWith("`") && p.endsWith("`"))
      return (
        <code key={`${key}-${i}`} className="rounded px-1 text-[12px]" style={{ background: "#e6e8ea" }}>
          {p.slice(1, -1)}
        </code>
      );
    return <span key={`${key}-${i}`}>{p}</span>;
  });
}

function renderMarkdown(text: string) {
  const blocks = text.replace(/\r\n/g, "\n").split(/\n{2,}|\n(?=#{1,3} )|\n---+\n/);
  const out: React.ReactNode[] = [];
  blocks.forEach((block, bi) => {
    const lines = block.split("\n").filter((l) => l.trim().length);
    if (!lines.length) return;
    const isList = lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l));
    if (isList) {
      const ordered = /^\s*\d+[.)]/.test(lines[0]);
      const items = lines.map((l, li) => (
        <li key={li} className="ml-4 list-outside">
          {inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ""), `${bi}-${li}`)}
        </li>
      ));
      out.push(ordered ? <ol key={bi} className="my-1 list-decimal space-y-0.5">{items}</ol> : <ul key={bi} className="my-1 list-disc space-y-0.5">{items}</ul>);
      return;
    }
    lines.forEach((l, li) => {
      const h = l.match(/^(#{1,3})\s+(.*)$/);
      if (h) {
        out.push(
          <p key={`${bi}-${li}`} className="mt-2 font-semibold first:mt-0">
            {inline(h[2], `${bi}-${li}`)}
          </p>
        );
        return;
      }
      if (/^-{3,}$/.test(l.trim())) return;
      out.push(
        <p key={`${bi}-${li}`} className="my-1 first:mt-0 last:mb-0">
          {inline(l, `${bi}-${li}`)}
        </p>
      );
    });
  });
  return out;
}

export function ChatPanel({
  initialMessages,
  tall = false,
}: {
  initialMessages: ChatMessage[];
  tall?: boolean;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    setInput("");
    setSending(true);
    setMessages((m) => [...m, { id: `local-${Date.now()}`, role: "user", content: text }]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      const data = await res.json();
      const reply = res.ok ? data.reply : `Error: ${data.error ?? res.statusText}`;
      setMessages((m) => [
        ...m,
        { id: `local-${Date.now()}-r`, role: "assistant", content: reply },
      ]);
      if (res.ok) router.refresh();
    } catch {
      setMessages((m) => [
        ...m,
        { id: `local-${Date.now()}-e`, role: "assistant", content: "Error: request failed." },
      ]);
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className={`flex flex-col rounded-xl bg-white ${tall ? "h-full" : ""}`}
      style={{ border: "1px solid #e9e9e9" }}
    >
      <div
        ref={scrollRef}
        className={`flex flex-col gap-2 overflow-y-auto p-4 ${tall ? "flex-1" : "max-h-72 min-h-24"}`}
      >
        {messages.length === 0 && (
          <p className="text-xs" style={{ color: "#9aa0a6" }}>
            Talk to LifeOS — it can touch any part of the app: &ldquo;boat is now worth 300&rdquo;,
            &ldquo;weighed 178&rdquo;, &ldquo;had 300g potatoes and two eggs&rdquo;, &ldquo;add a
            task: file the claim&rdquo;.
          </p>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={
              m.role === "user"
                ? "self-end rounded-lg px-3 py-1.5 text-sm text-white"
                : "self-start rounded-lg px-3 py-1.5 text-sm"
            }
            style={
              m.role === "user"
                ? { background: "#17181a" }
                : { background: "#f1f2f3", color: "#17181a" }
            }
          >
            {m.role === "assistant" ? renderMarkdown(m.content) : m.content}
          </div>
        ))}
        {sending && (
          <div
            className="self-start rounded-lg px-3 py-1.5 text-sm"
            style={{ background: "#f1f2f3", color: "#9aa0a6" }}
          >
            …
          </div>
        )}
      </div>
      <form onSubmit={send} className="flex gap-2 p-3" style={{ borderTop: "1px solid #e9e9e9" }}>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Speak or type — log anything"
          enterKeyHint="send"
          className="flex-1 rounded-lg px-3 py-2 text-sm outline-none"
          style={{ border: "1px solid #d9d9d9", color: "#17181a" }}
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="rounded-lg px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          style={{ background: "#ee5f33" }}
        >
          Send
        </button>
      </form>
    </div>
  );
}
