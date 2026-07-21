"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { ChatPanel } from "@/components/chat-panel";
import { IconChat, IconBell, IconHome, IconPulse, IconFinance, LogoMark } from "@/components/icons";
import { PrivacyToggle } from "@/components/privacy-toggle";
import { PushToggle } from "@/components/push-toggle";

const INK = "#17181a";
const SUB = "#6b7075";
const HAIRLINE = "#e9e9e9";
const ACCENT = "#ee5f33";

type ChatMessage = { id: string; role: "user" | "assistant"; content: string };

export function AppShell({
  active,
  chatMessages,
  notifications = [],
  smolovActive = false,
  children,
}: {
  active: "home" | "health" | "food" | "gym" | "smolov" | "finance" | "transactions";
  chatMessages: ChatMessage[];
  notifications?: string[];
  smolovActive?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [chatOpen, setChatOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);

  async function signOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const navItem = (href: string, label: string, isActive: boolean, sub = false) => (
    <Link
      href={href}
      className={`block rounded-lg px-3 py-1.5 text-[13px] ${sub ? "ml-6" : "font-medium"}`}
      style={
        isActive
          ? { background: INK, color: "#fff" }
          : { color: sub ? SUB : INK }
      }
    >
      {label}
    </Link>
  );

  return (
    <div className="flex min-h-dvh" style={{ background: "#fff", color: INK }}>
      {/* -------- Sidebar -------- */}
      <aside
        className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-1 px-4 py-5 sm:flex"
        style={{ borderRight: `1px solid ${HAIRLINE}` }}
      >
        <Link href="/" className="mb-5 flex items-center gap-2 px-2 text-[15px] font-bold tracking-tight">
          <LogoMark size={22} className="text-[#ee5f33]" /> LIFEOS
        </Link>
        <Link href="/" className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium" style={active === "home" ? { background: INK, color: "#fff" } : { color: INK }}><IconHome size={16} /> Home</Link>
        <div className="mt-1">
          <p className="flex items-center gap-2 px-3 py-1.5 text-[13px] font-medium" style={{ color: INK }}><IconPulse size={16} /> Health</p>
          {navItem("/health", "Health Data", active === "health", true)}
          {navItem("/food", "Food & Supplements", active === "food", true)}
          {navItem("/gym", "Gym", active === "gym", true)}
          {smolovActive && navItem("/smolov", "⚡ Smolov", active === "smolov", true)}
        </div>
        <div className="mt-1">
          <p className="flex items-center gap-2 px-3 py-1.5 text-[13px] font-medium" style={{ color: INK }}><IconFinance size={16} /> Finance</p>
          {navItem("/finance", "Overview", active === "finance", true)}
          {navItem("/transactions", "Transactions", active === "transactions", true)}
        </div>
      </aside>

      {/* -------- Main column -------- */}
      <div className="min-w-0 flex-1">
        <header
          className="sticky top-0 z-20 flex items-center justify-end gap-3 bg-white px-6 py-3"
          style={{ borderBottom: `1px solid ${HAIRLINE}` }}
        >
          {/* mobile nav */}
          <nav className="mr-auto flex gap-3 text-xs sm:hidden" style={{ color: SUB }}>
            <Link href="/">Home</Link>
            <Link href="/health">Health</Link>
            <Link href="/food">Food</Link>
            <Link href="/gym">Gym</Link>
            {smolovActive && <Link href="/smolov">⚡</Link>}
            <Link href="/finance">Finance</Link>
            <Link href="/transactions">Txns</Link>
          </nav>

          <PrivacyToggle />
          <button
            onClick={() => {
              setChatOpen(!chatOpen);
              setBellOpen(false);
            }}
            title="Chat — talk to LifeOS"
            className="rounded-full p-2 text-lg leading-none hover:bg-neutral-100"
          >
            <IconChat size={20} />
          </button>
          <div className="relative">
            <button
              onClick={() => {
                setBellOpen(!bellOpen);
                setChatOpen(false);
              }}
              title="Notifications"
              className="relative rounded-full p-2 text-lg leading-none hover:bg-neutral-100"
            >
              <IconBell size={20} />
              {notifications.length > 0 && (
                <span
                  className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white"
                  style={{ background: ACCENT }}
                >
                  {notifications.length}
                </span>
              )}
            </button>
            {bellOpen && (
              <div
                className="absolute right-0 top-11 z-30 w-72 rounded-xl bg-white p-3 shadow-lg"
                style={{ border: `1px solid ${HAIRLINE}` }}
              >
                <p className="mb-2 text-xs font-semibold">Notifications</p>
                {notifications.length ? (
                  <ul className="space-y-1.5">
                    {notifications.map((n, i) => (
                      <li key={i} className="flex items-start gap-2 text-[13px]" style={{ color: "#3c4043" }}>
                        <span style={{ color: ACCENT }}>●</span> {n}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs" style={{ color: SUB }}>
                    All caught up.
                  </p>
                )}
                <div className="mt-3 border-t pt-3" style={{ borderColor: HAIRLINE }}>
                  <PushToggle />
                </div>
              </div>
            )}
          </div>
          <button
            onClick={signOut}
            className="text-[13px] font-medium hover:opacity-70"
            style={{ color: INK }}
          >
            Log out
          </button>
        </header>

        <main className="px-6 pb-24 pt-6 sm:px-10">{children}</main>
      </div>

      {/* -------- Chat drawer -------- */}
      {chatOpen && (
        <div
          className="fixed bottom-0 right-0 top-0 z-30 flex w-full max-w-md flex-col bg-white shadow-2xl"
          style={{ borderLeft: `1px solid ${HAIRLINE}` }}
        >
          <div
            className="flex items-center justify-between px-4 py-3"
            style={{ borderBottom: `1px solid ${HAIRLINE}` }}
          >
            <p className="text-sm font-semibold">LifeOS Chat</p>
            <button onClick={() => setChatOpen(false)} className="text-lg" style={{ color: SUB }}>
              ✕
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <ChatPanel initialMessages={chatMessages} tall />
          </div>
        </div>
      )}
    </div>
  );
}
