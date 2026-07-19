"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

export function ChatPanel({ initialMessages }: { initialMessages: ChatMessage[] }) {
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
    <div className="flex flex-col rounded-xl border border-neutral-800 bg-neutral-950">
      <div
        ref={scrollRef}
        className="flex max-h-72 min-h-24 flex-col gap-2 overflow-y-auto p-4"
      >
        {messages.length === 0 && (
          <p className="text-xs text-neutral-500">
            Talk to LifeOS — &ldquo;Boat is now worth 300&rdquo;, &ldquo;Add a task: file the
            insurance claim, high priority&rdquo;, &ldquo;Feature idea: dark mode toggle&rdquo;.
          </p>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={
              m.role === "user"
                ? "self-end rounded-lg bg-neutral-100 px-3 py-1.5 text-sm text-black"
                : "self-start rounded-lg bg-neutral-800 px-3 py-1.5 text-sm text-neutral-100"
            }
          >
            {m.content}
          </div>
        ))}
        {sending && (
          <div className="self-start rounded-lg bg-neutral-800 px-3 py-1.5 text-sm text-neutral-400">
            …
          </div>
        )}
      </div>
      <form onSubmit={send} className="flex gap-2 border-t border-neutral-800 p-3">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Speak or type — log anything"
          enterKeyHint="send"
          className="flex-1 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none placeholder:text-neutral-600 focus:border-neutral-400"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          Send
        </button>
      </form>
    </div>
  );
}
