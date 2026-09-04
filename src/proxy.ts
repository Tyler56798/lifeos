import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseConfigured } from "@/lib/supabase/config";

// Public pages: no auth required (privacy/terms are referenced by third-party
// developer-portal registrations and must be reachable by their reviewers).
const PUBLIC_PATHS = ["/login", "/privacy", "/terms"];

// The coach (app_roles.role = 'coach') may only open the health pages. Every
// other page redirects to /health; finance API routes reject him on their own
// (owner-only guards) and the finance tables' RLS shows him no rows anyway.
const COACH_PATH_PREFIXES = ["/health", "/food", "/gym", "/smolov", "/privacy", "/terms"];

// Gate: every route except the public pages requires a session belonging to
// the owner, the demo account, or a registered coach. Anyone else is signed
// out and sent to /login.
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

  let role: "owner" | "demo" | "coach" | null = null;
  if (user && email) {
    if (email === allowedEmail) role = "owner";
    else if (demoEmail && email === demoEmail) role = "demo";
    else {
      // app_roles.self_read lets a session see only its own row.
      const { data } = await supabase.from("app_roles").select("role").eq("email", email).maybeSingle();
      if (data?.role === "coach") role = "coach";
    }
  }

  if (user && !role) {
    await supabase.auth.signOut();
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (!role && !isLoginPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (role === "coach") {
    const allowed = COACH_PATH_PREFIXES.some((p) => request.nextUrl.pathname.startsWith(p));
    if (!allowed) {
      const url = request.nextUrl.clone();
      url.pathname = "/health";
      return NextResponse.redirect(url);
    }
    return response;
  }

  if (role && isLoginPage) {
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
