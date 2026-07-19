export const metadata = { title: "Privacy — LifeOS" };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-xl px-6 py-16 text-sm leading-relaxed text-neutral-300">
      <h1 className="mb-4 text-xl font-semibold text-neutral-100">Privacy Policy</h1>
      <p className="mb-3">
        LifeOS is a private, single-user personal dashboard operated by its sole
        owner for their own use. It is not offered to the public and has no
        other users.
      </p>
      <p className="mb-3">
        Data synced from connected services (such as Oura or financial
        institutions) belongs to the owner, is stored in the owner&apos;s own
        private database, and is never sold, shared, or disclosed to any third
        party.
      </p>
      <p>Questions: tylerkhummel@gmail.com</p>
    </main>
  );
}
