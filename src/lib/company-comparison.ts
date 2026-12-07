import { z } from "zod";

const MAX_COMPANY_NAME = 120;
const MAX_CRITERION_LENGTH = 120;
const MAX_CELL_LENGTH = 1_000;

export const companyComparisonRequestSchema = z.strictObject({
  companies: z.array(z.string().trim().min(1).max(MAX_COMPANY_NAME)).length(3),
  criteria: z.array(z.string().trim().min(1).max(MAX_CRITERION_LENGTH)).min(2).max(5),
});

export const companyComparisonOutputSchema = z.strictObject({
  companies: z.array(z.strictObject({
    name: z.string().min(1).max(MAX_COMPANY_NAME),
    values: z.array(z.strictObject({
      criterion: z.string().min(1).max(MAX_CRITERION_LENGTH),
      value: z.string().min(1).max(MAX_CELL_LENGTH),
      sourceTitles: z.array(z.string().min(1).max(300)).max(8),
    })).min(2).max(5),
  })).length(3),
  recommendation: z.enum(["firm_1", "firm_2", "firm_3", "none"]),
  justification: z.string().min(1).max(1_000),
});

export type ComparisonSource = { title: string; url: string };
export type ComparisonCell = { value: string; sources: ComparisonSource[] };
export type CompanyComparison = {
  companies: string[];
  rows: { criterion: string; cells: ComparisonCell[] }[];
  recommendation: string | null;
  justification: string;
  sources: ComparisonSource[];
};

export function parseCompanyComparisonRequest(value: unknown) {
  const parsed = companyComparisonRequestSchema.safeParse(value);
  if (!parsed.success) {
    const tooLong = parsed.error.issues.some((issue) => issue.code === "too_big");
    return {
      success: false as const,
      status: tooLong ? 413 : 400,
      error: tooLong ? "Nazwy firm i kryteria są za długie." : "Podaj dokładnie trzy firmy oraz od 2 do 5 kryteriów.",
    };
  }
  const companies = parsed.data.companies;
  const criteria = parsed.data.criteria;
  if (new Set(companies.map((name) => name.toLocaleLowerCase("pl-PL"))).size !== 3) {
    return { success: false as const, status: 400, error: "Podaj trzy różne nazwy firm lub produktów." };
  }
  if (new Set(criteria.map((criterion) => criterion.toLocaleLowerCase("pl-PL"))).size !== criteria.length) {
    return { success: false as const, status: 400, error: "Każde kryterium powinno być inne." };
  }
  return { success: true as const, companies, criteria };
}

function sentenceCount(text: string) {
  return (text.match(/[.!?]+(?=\s|$)/g) ?? []).length;
}

function normalizeSourceTitle(title: string) {
  return title.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pl-PL");
}

export function collectComparisonSources(value: unknown): ComparisonSource[] {
  if (!Array.isArray(value)) return [];
  const sources: ComparisonSource[] = [];
  const seenUrls = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") continue;
    const item = candidate as Record<string, unknown>;
    if (item.type !== "source" || item.sourceType !== "url" || typeof item.url !== "string") continue;
    try {
      const url = new URL(item.url);
      if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || seenUrls.has(url.href)) continue;
      seenUrls.add(url.href);
      sources.push({
        title: typeof item.title === "string" && item.title.trim() ? item.title.trim().slice(0, 300) : url.hostname,
        url: url.href,
      });
      if (sources.length >= 30) break;
    } catch {
      // Invalid search source URLs are never returned as links.
    }
  }
  return sources;
}

function validateOutput(value: unknown, companies: string[], criteria: string[]) {
  const parsed = companyComparisonOutputSchema.safeParse(value);
  if (!parsed.success) return null;
  const output = parsed.data;
  if (!output.companies.every((company, index) => company.name.trim() === companies[index])) return null;
  for (const company of output.companies) {
    if (company.values.length !== criteria.length || !company.values.every((cell, index) => cell.criterion.trim() === criteria[index])) return null;
  }
  const justification = output.justification.trim();
  if (!justification || sentenceCount(justification) !== 1) return null;
  return { ...output, justification };
}

export function createCompanyComparison(
  value: unknown,
  rawSearchSources: unknown,
  companies: string[],
  criteria: string[],
): CompanyComparison | null {
  const output = validateOutput(value, companies, criteria);
  if (!output) return null;
  const sources = collectComparisonSources(rawSearchSources);
  const sourceByTitle = new Map<string, ComparisonSource[]>();
  const sourceByUrl = new Map(sources.map((source) => [source.url, source]));
  if (Array.isArray(rawSearchSources)) {
    for (const candidate of rawSearchSources) {
      if (!candidate || typeof candidate !== "object") continue;
      const item = candidate as Record<string, unknown>;
      if (item.type !== "source" || item.sourceType !== "url" || typeof item.url !== "string" || typeof item.title !== "string" || !item.title.trim()) continue;
      try {
        const source = sourceByUrl.get(new URL(item.url).href);
        if (!source) continue;
        const key = normalizeSourceTitle(item.title);
        sourceByTitle.set(key, [...(sourceByTitle.get(key) ?? []), source]);
      } catch {
        // The source was excluded from the validated search result list.
      }
    }
  }

  const companyValues = output.companies.map((company) => company.values.map((entry) => {
    const rawValue = entry.value.trim();
    if (!rawValue || /^brak danych$/iu.test(rawValue) || /(?:https?:\/\/|www\.)/iu.test(rawValue)) {
      return { value: "brak danych", sources: [] };
    }
    const citedSources = [...new Map(entry.sourceTitles
      .flatMap((title) => sourceByTitle.get(normalizeSourceTitle(title)) ?? [])
      .map((source) => [source.url, source] as const)).values()].slice(0, 3);
    return citedSources.length > 0
      ? { value: rawValue, sources: citedSources }
      : { value: "brak danych", sources: [] };
  }));

  const rows = criteria.map((criterion, criterionIndex) => ({
    criterion,
    cells: companyValues.map((values) => values[criterionIndex]),
  }));
  const minimumCommonCriteria = Math.max(2, Math.ceil(criteria.length / 2));
  const commonCriteriaCount = rows.filter((row) => row.cells.every((cell) => cell.value !== "brak danych")).length;
  const enoughData = commonCriteriaCount >= minimumCommonCriteria;
  const recommendation = enoughData && output.recommendation !== "none"
    ? companies[Number(output.recommendation.at(-1)) - 1] ?? null
    : null;
  const justification = enoughData
    ? output.justification
    : "Brakuje potwierdzonych danych dla wystarczającej liczby wspólnych kryteriów, dlatego nie rekomenduję żadnej firmy.";

  return { companies, rows, recommendation, justification, sources };
}

export async function executeCompanyComparison(
  generate: () => Promise<{ output: unknown; sources: unknown }>,
  companies: string[],
  criteria: string[],
): Promise<{ success: true; comparison: CompanyComparison } | { success: false; error: string }> {
  try {
    const generated = await generate();
    const comparison = createCompanyComparison(generated.output, generated.sources, companies, criteria);
    if (!comparison) return { success: false, error: "Wynik porównania nie przeszedł walidacji. Spróbuj ponownie." };
    return { success: true, comparison };
  } catch {
    return { success: false, error: "Nie udało się porównać firm. Spróbuj ponownie." };
  }
}
