import { generateText, Output } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { z } from "zod";
import { createWorkshopTools } from "../../../../lib/workshop-tools";
import { getKnowledgeBaseSupabaseClient } from "../../../../lib/supabase-admin";
import {
  createMorningBriefing,
  createMorningBriefingHandler,
  createMorningCronEventId,
  executeScheduledBriefing,
  formatRateResult,
  formatWeatherResult,
  parseGoogleNewsRss,
  resolveBriefingTrigger,
  type BriefingTriggerType,
  type MorningBriefing,
} from "../../../../lib/morning-briefing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const summarySchema = z.strictObject({ summary: z.string().trim().min(1).max(2_000) });

async function fetchNews() {
  const url = new URL("https://news.google.com/rss/search");
  url.search = new URLSearchParams({ q: "sztuczna inteligencja małe firmy when:7d", hl: "pl", gl: "PL", ceid: "PL:pl" }).toString();
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/rss+xml, application/xml, text/xml", "User-Agent": "moj-chatbot-laba/1.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return [];
    return parseGoogleNewsRss(await response.text());
  } catch {
    return [];
  }
}

async function generateBriefing(triggerType: BriefingTriggerType): Promise<MorningBriefing> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const modelId = process.env.OPENROUTER_BRIEFING_MODEL?.trim() || process.env.OPENROUTER_MODEL?.trim();
  if (!apiKey || !modelId) throw new Error("Missing model configuration");

  const workshopTools = createWorkshopTools({
    modelId,
    environment: {
      openrouterApiKey: Boolean(apiKey),
      openrouterModel: Boolean(process.env.OPENROUTER_MODEL?.trim()),
      supabaseUrl: Boolean(process.env.SUPABASE_URL?.trim()),
      supabasePublishableKey: Boolean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim()),
    },
  });
  const [weatherResult, eurResult, usdResult, sources] = await Promise.all([
    workshopTools.pogoda.execute({ city: "Warszawa", day: "dziś" }, { toolCallId: "briefing-weather", messages: [], context: {} }),
    workshopTools.waluty.execute({ code: "EUR", amount: 1 }, { toolCallId: "briefing-eur", messages: [], context: {} }),
    workshopTools.waluty.execute({ code: "USD", amount: 1 }, { toolCallId: "briefing-usd", messages: [], context: {} }),
    fetchNews(),
  ]);
  const weather = formatWeatherResult(weatherResult);
  const eurPln = formatRateResult(eurResult);
  const usdPln = formatRateResult(usdResult);
  const openrouter = createOpenRouter({ apiKey });
  const generated = await generateText({
    model: openrouter(modelId),
    output: Output.object({ schema: summarySchema, name: "morning_briefing_summary" }),
    instructions: "Pisz po polsku. Przygotuj podsumowanie porannego briefingu w 4–5 zdaniach, wyłącznie na podstawie przekazanych danych. Nie dopowiadaj faktów. Jeśli któregoś źródła brakuje, zaznacz brak danych. Nie twórz linków.",
    prompt: JSON.stringify({ weather, eurPln, usdPln, news: sources.map(({ title, publishedAt, source }) => ({ title, publishedAt, source })) }),
  });
  const briefing = createMorningBriefing({ summary: generated.output.summary, weather, eurPln, usdPln, sources, trigger_type: triggerType });
  if (!briefing) throw new Error("Invalid briefing summary");
  return briefing;
}

async function saveManualBriefing(briefing: MorningBriefing) {
  const { error } = await getKnowledgeBaseSupabaseClient().from("briefings").insert({
    content: briefing.content,
    status: briefing.status,
    trigger_type: briefing.trigger_type,
    sources: briefing.sources,
  });
  if (error) throw new Error("Briefing persistence failed");
}

async function reserveCronBriefing(eventId: string) {
  const { error } = await getKnowledgeBaseSupabaseClient().from("briefings").insert({
    event_id: eventId,
    content: "Automatyczny Morning Briefing jest w trakcie przygotowania.",
    status: "processing",
    trigger_type: "cron",
    sources: [],
  });
  if (error?.code === "23505") return false;
  if (error) throw new Error("Cron reservation failed");
  return true;
}

async function completeCronBriefing(eventId: string, briefing: MorningBriefing) {
  const { data, error } = await getKnowledgeBaseSupabaseClient()
    .from("briefings")
    .update({ content: briefing.content, status: "ok", trigger_type: "cron", sources: briefing.sources })
    .eq("event_id", eventId)
    .select("event_id")
    .maybeSingle();
  return !error && data?.event_id === eventId;
}

async function failCronBriefing(eventId: string) {
  const { error } = await getKnowledgeBaseSupabaseClient()
    .from("briefings")
    .update({
      content: "Nie udało się przygotować automatycznego Morning Briefingu.",
      status: "error",
      trigger_type: "cron",
      sources: [],
    })
    .eq("event_id", eventId);
  if (error) throw new Error("Cron error status update failed");
}

async function runBriefing(request: Request) {
  const triggerType = resolveBriefingTrigger(request);
  if (triggerType === "ręcznie") {
    const briefing = await generateBriefing(triggerType);
    await saveManualBriefing(briefing);
    return briefing;
  }

  const eventId = createMorningCronEventId();
  const result = await executeScheduledBriefing(eventId, {
    reserve: reserveCronBriefing,
    generate: () => generateBriefing("cron"),
    complete: completeCronBriefing,
    fail: failCronBriefing,
  });
  if (result.kind === "duplicate") {
    return { duplicate: true, message: "Automatyczny briefing na dziś już istnieje lub jest w trakcie przygotowania." };
  }
  if (result.kind === "failed") throw new Error("Scheduled briefing failed");
  return result.result;
}

export async function GET(request: Request) {
  return createMorningBriefingHandler({
    secret: process.env.CRON_SECRET,
    run: runBriefing,
  })(request);
}
