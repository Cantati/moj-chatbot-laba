import { createSupabaseServerClient, requireSupabaseUser } from "../../../lib/supabase-auth";
import { createConversationRepository } from "../../../lib/supabase";
import { newConversationGreeting } from "../../../lib/user-profile";

export async function GET(request: Request) {
  const user = await requireSupabaseUser(request);
  if (user instanceof Response) return user;

  try {
    const repository = createConversationRepository(await createSupabaseServerClient(), user.id);
    const url = new URL(request.url);
    if (url.searchParams.get("view") === "list") {
      const conversations = await repository.listConversations();
      return Response.json({ conversations }, { headers: { "Cache-Control": "no-store" } });
    }

    const conversationId = url.searchParams.get("conversationId");
    if (conversationId !== null) {
      const result = await repository.loadConversation(conversationId);
      if (!result) return Response.json({ error: "Nie znaleziono tej rozmowy." }, { status: 404 });
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    }

    const result = await repository.loadLatestConversation();
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Nie udało się wczytać rozmowy z pamięci." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const user = await requireSupabaseUser(request);
  if (user instanceof Response) return user;

  try {
    const repository = createConversationRepository(await createSupabaseServerClient(), user.id);
    const profile = await repository.getUserProfile();
    const conversation = await repository.createConversation();
    const greeting = newConversationGreeting(profile?.name ?? null);
    await repository.saveMessage(conversation.id, "assistant", { parts: [{ type: "text", text: greeting }] });
    const restored = await repository.loadConversation(conversation.id);
    return Response.json(
      { conversation, messages: restored?.messages ?? [] },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "Nie udało się rozpocząć nowej rozmowy." }, { status: 503 });
  }
}
