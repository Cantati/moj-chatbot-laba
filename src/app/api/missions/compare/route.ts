import { generateText, isStepCount, Output } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { requireSupabaseUser } from "../../../../lib/supabase-auth";
import {
  companyComparisonOutputSchema,
  executeCompanyComparison,
  parseCompanyComparisonRequest,
} from "../../../../lib/company-comparison";

const COMPARISON_INSTRUCTIONS = `Porównujesz dokładnie trzy firmy lub produkty według identycznych kryteriów. Najpierw użyj narzędzia web_search. Oprzyj każdą wartość wyłącznie na wynikach tego wyszukiwania. Dla każdej komórki z faktem podaj dokładny tytuł co najmniej jednego źródła z wyników web_search w sourceTitles. Nie twórz URL-i ani tytułów źródeł. Jeśli nie możesz wskazać pasującego tytułu z wyników, wpisz value dokładnie „brak danych” i zostaw sourceTitles puste.

Nie wymyślaj cen, liczby funkcji ani dostępności usług. Wartości cenowe podawaj tylko wtedy, gdy źródło potwierdza wymagany kraj, okres i rodzaj planu. Nie mieszaj planów bezpłatnych z płatnymi; wyraźnie porównuj ten sam rodzaj planu, a przy braku jasnych danych wpisz „brak danych”. Nie zakładaj, że funkcja lub usługa jest dostępna, jeżeli źródło tego nie potwierdza.

Rekomendacja ma wynikać wyłącznie z danych przedstawionych w tabeli. Jeśli wspólnych, potwierdzonych danych jest za mało, ustaw recommendation na „none” i wyjaśnij to jednym zdaniem. Justification ma mieć dokładnie jedno zdanie po polsku. Nie dodawaj źródeł do odpowiedzi poza polami sourceTitles.`;

export async function POST(request: Request) {
  const user = await requireSupabaseUser(request);
  if (user instanceof Response) return user;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Nieprawidłowe żądanie." }, { status: 400 });
  }

  const input = parseCompanyComparisonRequest(body);
  if (!input.success) return Response.json({ error: input.error }, { status: input.status });

  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const modelId = process.env.OPENROUTER_MODEL?.trim();
  if (!apiKey || !modelId) {
    return Response.json({ error: "Brak konfiguracji modelu. Skontaktuj się z administratorem aplikacji." }, { status: 503 });
  }

  const openrouter = createOpenRouter({ apiKey });
  const result = await executeCompanyComparison(async () => {
    const searchSources: unknown[] = [];
    const response = await generateText({
      model: openrouter(modelId),
      instructions: COMPARISON_INSTRUCTIONS,
      prompt: `Porównaj te firmy lub produkty w podanej kolejności i użyj wszystkich kryteriów w tej samej kolejności:\n${JSON.stringify({ companies: input.companies, criteria: input.criteria })}`,
      output: Output.object({ schema: companyComparisonOutputSchema, name: "three_company_comparison" }),
      tools: { web_search: openrouter.tools.webSearch({ maxResults: 10, engine: "native" }) },
      stopWhen: isStepCount(6),
      onStepFinish: ({ sources }) => {
        searchSources.push(...sources);
      },
      abortSignal: request.signal,
    });
    return { output: response.output, sources: searchSources };
  }, input.companies, input.criteria);

  if (!result.success) return Response.json({ error: result.error }, { status: 502 });
  return Response.json({ comparison: result.comparison }, { headers: { "Cache-Control": "no-store" } });
}
