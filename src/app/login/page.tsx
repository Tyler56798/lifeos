import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in — LifeOS" };

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">LifeOS</h1>
        <p className="mb-8 text-sm text-neutral-400">
          Private dashboard. Owner sign-in only.
        </p>
        <LoginForm />
      </div>
    </main>
  );
}
