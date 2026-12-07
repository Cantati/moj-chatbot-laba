import { z } from "zod";

export const missionReportRequestSchema = z.strictObject({
  topic: z.string().trim().min(1).max(200),
});

export const missionReportContentSchema = z.strictObject({
  summary: z.string().min(1).max(4_000),
  keyInformation: z.array(z.string().min(1).max(1_000)).min(4).max(6),
  conclusions: z.array(z.string().min(1).max(1_000)).min(2).max(3),
});

export type MissionReportContent = {
  summary: string;
  keyInformation: string[];
  conclusions: string[];
};
export type MissionReportSource = { title: string; url: string };
export type MissionReport =
  | ({ hasSources: true } & MissionReportContent & { sources: MissionReportSource[] })
  | { hasSources: false; summary: null; keyInformation: []; conclusions: []; sources: []; message: string };

export function parseMissionReportRequest(value: unknown) {
  const parsed = missionReportRequestSchema.safeParse(value);
  if (parsed.success) return { success: true as const, topic: parsed.data.topic };
  const tooLong = parsed.error.issues.some((issue) => issue.path[0] === "topic" && issue.code === "too_big");
  return {
    success: false as const,
    status: tooLong ? 413 : 400,
    error: tooLong ? "Temat może mieć maksymalnie 200 znaków." : "Podaj temat raportu (maksymalnie 200 znaków).",
  };
}

export function validateMissionReportContent(value: unknown): MissionReportContent | null {
  const parsed = missionReportContentSchema.safeParse(value);
  if (!parsed.success) return null;
  const result = {
    summary: parsed.data.summary.trim(),
    keyInformation: parsed.data.keyInformation.map((item) => item.trim()),
    conclusions: parsed.data.conclusions.map((item) => item.trim()),
  };
  const summarySentences = (result.summary.match(/[.!?]+(?=\s|$)/g) ?? []).length;
  if (
    summarySentences !== 3 ||
    !result.summary ||
    result.keyInformation.some((item) => !item) ||
    result.conclusions.some((item) => !item)
  ) return null;
  return result;
}

export function collectMissionReportSources(value: unknown): MissionReportSource[] {
  if (!Array.isArray(value)) return [];
  const sources: MissionReportSource[] = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") continue;
    const item = candidate as Record<string, unknown>;
    if (item.type !== "source" || item.sourceType !== "url" || typeof item.url !== "string") continue;
    try {
      const url = new URL(item.url);
      if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || seen.has(url.href)) continue;
      seen.add(url.href);
      sources.push({ title: typeof item.title === "string" && item.title.trim() ? item.title.trim().slice(0, 300) : url.hostname, url: url.href });
      if (sources.length === 10) break;
    } catch {
      // Invalid source URLs are omitted rather than shown as clickable links.
    }
  }
  return sources;
}

export function createMissionReport(content: unknown, searchSources: unknown): MissionReport | null {
  const sources = collectMissionReportSources(searchSources);
  if (sources.length === 0) {
    return {
      hasSources: false,
      summary: null,
      keyInformation: [],
      conclusions: [],
      sources: [],
      message: "Nie znaleziono źródeł. Raport nie zawiera niepotwierdzonych informacji.",
    };
  }
  const validatedContent = validateMissionReportContent(content);
  if (!validatedContent) return null;
  return { hasSources: true, ...validatedContent, sources };
}

export async function executeMissionReport(
  generate: () => Promise<{ output: unknown; sources: unknown }>,
): Promise<{ success: true; report: MissionReport } | { success: false; error: string }> {
  try {
    const generated = await generate();
    const report = createMissionReport(generated.output, generated.sources);
    if (!report) return { success: false, error: "Wynik raportu nie przeszedł walidacji. Spróbuj ponownie." };
    return { success: true, report };
  } catch {
    return { success: false, error: "Nie udało się przygotować raportu. Spróbuj ponownie." };
  }
}
