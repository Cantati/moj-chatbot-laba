import { generateText, Output } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { requireSupabaseUser } from "../../../lib/supabase-auth";
import {
  createEmailTriagePrompt,
  emailTriageResultSchema,
  parseEmailTriageRequest,
  processEmailTriageBatch,
} from "../../../lib/email-triage";

export async function POST(request: Request) {
  const user = await requireSupabaseUser(request);
  if (user instanceof Response) return user;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Nieprawidłowe żądanie." }, { status: 400 });
  }

  const input = parseEmailTriageRequest(body);
  if (!input.success) return Response.json({ error: input.error }, { status: input.status });

  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const modelId = process.env.OPENROUTER_MODEL?.trim();
  if (!apiKey || !modelId) {
    return Response.json({ error: "Brak konfiguracji modelu. Skontaktuj się z administratorem aplikacji." }, { status: 503 });
  }

  const openrouter = createOpenRouter({ apiKey });
  const results = await processEmailTriageBatch(input.emails, async (email) => {
    const response = await generateText({
      model: openrouter(modelId),
      output: Output.object({ schema: emailTriageResultSchema, name: "email_triage_result" }),
      prompt: createEmailTriagePrompt(email),
      abortSignal: request.signal,
    });
    return response.output;
  });

  return Response.json({ results }, { headers: { "Cache-Control": "no-store" } });
}
