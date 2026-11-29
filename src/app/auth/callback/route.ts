import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "../../../lib/supabase-auth";

function redirectToLogin(request: NextRequest) {
  const url = new URL("/login", request.url);
  url.searchParams.set("error", "oauth");
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  const authError = request.nextUrl.searchParams.get("error");
  const code = request.nextUrl.searchParams.get("code");
  if (authError || !code) return redirectToLogin(request);

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return redirectToLogin(request);

    return NextResponse.redirect(new URL("/", request.url));
  } catch {
    return redirectToLogin(request);
  }
}
