import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const articleSchema = z.strictObject({
  title: z.string().trim().min(1),
  publishedAt: z.string().datetime(),
  source: z.string().trim().min(1),
  url: z.string().url(),
});

export const morningBriefingSchema = z.strictObject({
  content: z.string().trim().min(1),
  status: z.literal("ok"),
  trigger_type: z.enum(["cron", "ręcznie", "webhook"]),
  sources: z.array(articleSchema).max(3),
});

export type MorningBriefing = z.infer<typeof morningBriefingSchema>;
export type BriefingArticle = z.infer<typeof articleSchema>;
export type BriefingTriggerType = MorningBriefing["trigger_type"];

export function resolveBriefingTrigger(request: Request): "cron" | "ręcznie" {
  return request.headers.get("x-vercel-cron-schedule") === "0 5 * * *" ? "cron" : "ręcznie";
}

export function createMorningCronEventId(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const date = Object.fromEntries(parts.filter((part) => part.type !== "literal").map(({ type, value }) => [type, value]));
  return `cron:morning:${date.year}-${date.month}-${date.day}`;
}

export async function executeScheduledBriefing<T>(eventId: string, dependencies: {
  reserve: (eventId: string) => Promise<boolean>;
  generate: () => Promise<T>;
  complete: (eventId: string, result: T) => Promise<boolean>;
  fail: (eventId: string) => Promise<void>;
}): Promise<{ kind: "duplicate" } | { kind: "complete"; result: T } | { kind: "failed" }> {
  try {
    if (!await dependencies.reserve(eventId)) return { kind: "duplicate" };
  } catch {
    return { kind: "failed" };
  }

  const markFailed = async () => {
    try { await dependencies.fail(eventId); } catch { /* Kontrolowany wynik błędu bez ujawniania szczegółów. */ }
  };
  try {
    const result = await dependencies.generate();
    if (!await dependencies.complete(eventId, result)) {
      await markFailed();
      return { kind: "failed" };
    }
    return { kind: "complete", result };
  } catch {
    await markFailed();
    return { kind: "failed" };
  }
}

function decodeXml(value: string) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, code: string) => {
      const number = code[0].toLowerCase() === "x" ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10);
      return Number.isFinite(number) ? String.fromCodePoint(number) : "";
    })
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .trim();
}

function tagText(xml: string, tag: string) {
  const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(new RegExp(`<${escapedTag}\\b[^>]*>([\\s\\S]*?)<\\/${escapedTag}>`, "i"));
  return match ? decodeXml(match[1]) : "";
}

export function parseGoogleNewsRss(xml: string, now = new Date()): BriefingArticle[] {
  const cutoff = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const articles: BriefingArticle[] = [];
  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const item = match[1];
    const title = tagText(item, "title");
    const rawUrl = tagText(item, "link");
    const rawDate = tagText(item, "pubDate");
    const published = new Date(rawDate);
    if (!title || !rawUrl || Number.isNaN(published.getTime()) || published.getTime() < cutoff || published > now) continue;
    try {
      const url = new URL(rawUrl);
      if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) continue;
      const explicitSource = tagText(item, "source");
      articles.push({
        title,
        publishedAt: published.toISOString(),
        source: explicitSource || url.hostname,
        url: url.href,
      });
      if (articles.length === 3) break;
    } catch {
      // Pomijamy nieprawidłowy link z RSS.
    }
  }
  return articles;
}

export function createMorningBriefing(input: {
  summary: string;
  weather: string;
  eurPln: string;
  usdPln: string;
  sources: BriefingArticle[];
  trigger_type: BriefingTriggerType;
}): MorningBriefing | null {
  const summary = input.summary.trim();
  const sentences = summary.match(/[^.!?]+[.!?]+(?=\s|$)/g) ?? [];
  if (sentences.length < 4 || sentences.length > 5) return null;
  const news = input.sources.length
    ? input.sources.map((source, index) => {
      const date = new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeZone: "Europe/Warsaw" }).format(new Date(source.publishedAt));
      return `${index + 1}. [${source.title}](${source.url}) — ${source.source}, ${date}`;
    }).join("\n")
    : "Brak wiadomości z ostatnich 7 dni.";
  return morningBriefingSchema.parse({
    content: [
      "## Podsumowanie", summary,
      "## Pogoda — Warszawa", input.weather,
      "## Kursy walut", `EUR/PLN: ${input.eurPln}`, `USD/PLN: ${input.usdPln}`,
      "## Wiadomości (ostatnie 7 dni)", news,
    ].join("\n\n"),
    status: "ok",
    trigger_type: input.trigger_type,
    sources: input.sources,
  });
}

export type BriefingHistoryRecord = {
  id: string | number;
  created_at: string;
  content: string;
  status: string;
  trigger_type: string;
  sources: unknown;
};

export async function loadBriefingsHistory(dependencies: {
  getUser: () => Promise<unknown>;
  read: () => Promise<{ data: unknown; error: unknown }>;
}) {
  try {
    const user = await dependencies.getUser();
    if (!user) return { kind: "unauthorized" as const };
    const result = await dependencies.read();
    if (result.error || !Array.isArray(result.data)) return { kind: "error" as const };
    return { kind: "ok" as const, records: result.data.slice(0, 20) as BriefingHistoryRecord[] };
  } catch {
    return { kind: "error" as const };
  }
}

function authorized(request: Request, secret: string) {
  const supplied = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const digest = (value: string) => createHmac("sha256", "morning-briefing-auth").update(value).digest();
  return timingSafeEqual(digest(supplied), digest(expected));
}

export function createMorningBriefingHandler(options: {
  secret?: string;
  run: (request: Request) => Promise<unknown>;
}) {
  return async (request: Request) => {
    const headers = { "Cache-Control": "no-store, max-age=0" };
    if (!options.secret?.trim()) {
      return Response.json({ error: "Brak autoryzacji." }, { status: 401, headers });
    }
    if (!authorized(request, options.secret)) {
      return Response.json({ error: "Brak autoryzacji." }, { status: 401, headers });
    }
    try {
      const briefing = await options.run(request);
      return Response.json({ briefing }, { headers });
    } catch {
      return Response.json({ error: "Nie udało się przygotować briefingu." }, { status: 500, headers });
    }
  };
}

export function formatWeatherResult(value: unknown) {
  if (!value || typeof value !== "object") return "Brak danych pogodowych.";
  const data = value as Record<string, unknown>;
  if (typeof data.error === "string") return "Brak danych pogodowych.";
  if (typeof data.weather !== "string" || typeof data.temperatureMinC !== "number" || typeof data.temperatureMaxC !== "number") return "Brak danych pogodowych.";
  const precipitation = typeof data.precipitationProbabilityMaxPercent === "number" ? `, prawdopodobieństwo opadów do ${data.precipitationProbabilityMaxPercent}%` : "";
  return `${data.weather}, ${data.temperatureMinC}–${data.temperatureMaxC}°C${precipitation}.`;
}

export function formatRateResult(value: unknown) {
  if (!value || typeof value !== "object") return "Brak danych.";
  const data = value as Record<string, unknown>;
  if (typeof data.error === "string" || typeof data.rateToPLN !== "number" || typeof data.rateDate !== "string") return "Brak danych.";
  return `${data.rateToPLN} PLN (notowanie NBP z ${data.rateDate})`;
}
