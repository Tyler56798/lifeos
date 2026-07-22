import { LoginForm } from "./login-form";
import { supabaseConfigured } from "@/lib/supabase/config";

export const metadata = { title: "Sign in — LifeOS" };

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">LifeOS</h1>
        <p className="mb-8 text-sm text-[#6b7075]">
          Private dashboard. Owner sign-in only.
        </p>
        {supabaseConfigured() ? <LoginForm /> : <SetupNotice />}
        {supabaseConfigured() && process.env.DEMO_EMAIL && (
          <a
            href="/api/demo"
            className="mt-4 block w-full rounded-lg border px-4 py-2.5 text-center text-sm font-medium"
            style={{ borderColor: "#d9d9d9", color: "#3c4043" }}
          >
            👀 View class demo — sample data, no sign-in
          </a>
        )}
      </div>
    </main>
  );
}

function SetupNotice() {
  return (
    <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 p-4 text-sm leading-relaxed text-amber-200">
      <p className="mb-2 font-medium">Supabase isn&apos;t configured yet.</p>
      <p className="text-amber-200/80">
        Fill in <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
        <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> in{" "}
        <code className="font-mono">.env.local</code>, then restart the dev
        server.
      </p>
    </div>
  );
}
