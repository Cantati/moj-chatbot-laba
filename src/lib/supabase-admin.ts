import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let knowledgeBaseClient: SupabaseClient | undefined;

/** Service-role access is reserved for the intentionally shared RAG knowledge base. */
export function getKnowledgeBaseSupabaseClient(): SupabaseClient {
  if (knowledgeBaseClient) return knowledgeBaseClient;

  const url = process.env.SUPABASE_URL?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !secretKey) {
    if (process.env.NODE_ENV === "development") {
      console.warn("[supabase-diagnostic]", JSON.stringify({
        stage: "knowledge_base_configuration",
        supabaseUrlSet: Boolean(url),
        supabaseSecretKeySet: Boolean(secretKey),
      }));
    }
    throw new Error("Supabase knowledge base configuration is missing.");
  }

  knowledgeBaseClient = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });
  return knowledgeBaseClient;
}
