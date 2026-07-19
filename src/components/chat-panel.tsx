"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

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
            {m.content}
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
