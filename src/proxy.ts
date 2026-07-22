import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseConfigured } from "@/lib/supabase/config";

// Public pages: no auth required (privacy/terms are referenced by third-party
// developer-portal registrations and must be reachable by their reviewers).
const PUBLIC_PATHS = ["/login", "/privacy", "/terms"];

// Single-user gate: every route except the public pages requires a session
// belonging to ALLOWED_EMAIL. Anyone else is signed out and sent to /login.
export async function proxy(request: NextRequest) {
  // API routes enforce their own auth (owner session or CRON_SECRET) —
  // redirecting them to /login would break cron jobs and fetch() calls.
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.next({ request });
  }

  if (PUBLIC_PATHS.includes(request.nextUrl.pathname) && request.nextUrl.pathname !== "/login") {
    return NextResponse.next({ request });
  }

  // Before Supabase credentials exist, /login renders a setup notice.
  if (!supabaseConfigured()) {
    if (request.nextUrl.pathname === "/login") {
      return NextResponse.next({ request });
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isLoginPage = request.nextUrl.pathname === "/login";
  const allowedEmail = process.env.ALLOWED_EMAIL?.toLowerCase();
  const demoEmail = process.env.DEMO_EMAIL?.toLowerCase();
  const email = user?.email?.toLowerCase();
  const isOwner =
    !!user && !!email && (email === allowedEmail || (!!demoEmail && email === demoEmail));

  if (user && !isOwner) {
    await supabase.auth.signOut();
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (!isOwner && !isLoginPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (isOwner && isLoginPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: [
    // Everything except static assets, images, and PWA files.
    "/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/).*)",
  ],
};
