import { createSupabaseServerClient } from "../../../../lib/supabase-auth";

export async function POST() {
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) return Response.json({ error: "Nie udało się wylogować. Spróbuj ponownie." }, { status: 503 });
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Nie udało się wylogować. Spróbuj ponownie." }, { status: 503 });
  }
}
