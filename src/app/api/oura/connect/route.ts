import { NextResponse } from "next/server";
import { getRealOwner } from "@/lib/auth";

// Kicks off the Oura OAuth flow.
export async function GET(request: Request) {
  const user = await getRealOwner();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const origin = new URL(request.url).origin;
  const params = new URLSearchParams({
    response_type: "code",
    client_id: process.env.OURA_CLIENT_ID!,
    redirect_uri: `${origin}/api/oura/callback`,
    scope: "daily heartrate personal",
    state: user.id,
  });
  return NextResponse.redirect(`https://cloud.ouraring.com/oauth/authorize?${params}`);
}
