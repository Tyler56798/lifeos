// True once real Supabase credentials are in .env.local — lets the app render
// a setup notice instead of crashing before the project is wired up.
export function supabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return !!url && !!key && !url.includes("YOUR-PROJECT-REF");
}
