import { getVerifiedSupabaseUser } from "../../../../lib/supabase-auth";
import { getAuthAvatarUrl, getAuthDisplayName } from "../../../../lib/auth-display";

export async function GET(request: Request) {
  const user = await getVerifiedSupabaseUser(request);
  return Response.json(
    {
      authenticated: Boolean(user),
      email: user?.email ?? null,
      name: user ? getAuthDisplayName(user.user_metadata) : null,
      avatarUrl: user ? getAuthAvatarUrl(user.user_metadata) : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
