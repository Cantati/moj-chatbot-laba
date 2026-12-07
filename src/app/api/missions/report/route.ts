import { generateText, isStepCount, Output } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { requireSupabaseUser } from "../../../../lib/supabase-auth";
import {
  executeMissionReport,
  missionReportContentSchema,
  parseMissionReportRequest,
} from "../../../../lib/mission-report";

const REPORT_INSTRUCTIONS = `Przygotuj rzetelny raport po polsku na zadany temat. Najpierw użyj dostępnego narzędzia web_search. Oprzyj wszystkie fakty wyłącznie na informacjach uzyskanych z wyników wyszukiwania. Nie zgaduj, nie dopowiadaj faktów i nie dodawaj linków ani źródeł do pól wyniku. Sekcja źródeł jest tworzona przez serwer z rzeczywistych źródeł narzędzia.

Zwróć:
- summary: dokładnie 3 zdania podsumowania.
- keyInformation: 4–6 najważniejszych punktów.
- conclusions: 2–3 wnioski oparte na znalezionych informacjach.

Jeśli źródła nie potwierdzają informacji, zaznacz niepewność i nie przedstawiaj jej jako faktu. Wynik ma być zwięzły i po polsku.`;

export async function POST(request: Request) {
  const user = await requireSupabaseUser(request);
  if (user instanceof Response) return user;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Nieprawidłowe żądanie." }, { status: 400 });
  }

  const input = parseMissionReportRequest(body);
  if (!input.success) return Response.json({ error: input.error }, { status: input.status });

  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const modelId = process.env.OPENROUTER_MODEL?.trim();
  if (!apiKey || !modelId) {
    return Response.json({ error: "Brak konfiguracji modelu. Skontaktuj się z administratorem aplikacji." }, { status: 503 });
  }

  const openrouter = createOpenRouter({ apiKey });
  const result = await executeMissionReport(async () => {
    const searchSources: unknown[] = [];
    const response = await generateText({
      model: openrouter(modelId),
      instructions: REPORT_INSTRUCTIONS,
      prompt: `Wyszukaj aktualne, wiarygodne informacje na temat: ${input.topic}`,
      output: Output.object({ schema: missionReportContentSchema, name: "mission_report" }),
      tools: { web_search: openrouter.tools.webSearch({ maxResults: 5, engine: "native" }) },
      stopWhen: isStepCount(5),
      onStepFinish: ({ sources }) => {
        searchSources.push(...sources);
      },
      abortSignal: request.signal,
    });
    return { output: response.output, sources: searchSources };
  });

  if (!result.success) return Response.json({ error: result.error }, { status: 502 });
  return Response.json({ report: result.report }, { headers: { "Cache-Control": "no-store" } });
}
