import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  createMorningBriefing,
  createMorningCronEventId,
  createMorningBriefingHandler,
  executeScheduledBriefing,
  formatRateResult,
  formatWeatherResult,
  loadBriefingsHistory,
  parseGoogleNewsRss,
  resolveBriefingTrigger,
} from "./morning-briefing.ts";

test("brak i błędny bearer secret zwracają 401 przed uruchomieniem pracy", async () => {
  let runs = 0;
  const handler = createMorningBriefingHandler({ secret: "test-secret", run: async () => { runs += 1; } });
  const missing = await handler(new Request("http://localhost/api/cron/morning"));
  const wrong = await handler(new Request("http://localhost/api/cron/morning", { headers: { authorization: "Bearer wrong" } }));
  assert.equal(missing.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(runs, 0);
  assert.equal(missing.headers.get("cache-control"), "no-store, max-age=0");
});

test("poprawny sekret bez nagłówka harmonogramu oznacza ręczne uruchomienie", async () => {
  let runs = 0;
  const handler = createMorningBriefingHandler({ secret: "test-secret", run: async (request) => {
    runs += 1;
    return { trigger_type: resolveBriefingTrigger(request) };
  } });
  const response = await handler(new Request("http://localhost/api/cron/morning", { headers: { authorization: "Bearer test-secret" } }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).briefing.trigger_type, "ręcznie");
  assert.equal(runs, 1);
});

test("poprawny sekret z oczekiwanym harmonogramem oznacza cron", async () => {
  let runs = 0;
  const handler = createMorningBriefingHandler({ secret: "test-secret", run: async (request) => {
    runs += 1;
    return { trigger_type: resolveBriefingTrigger(request) };
  } });
  const response = await handler(new Request("http://localhost/api/cron/morning", { headers: {
    authorization: "Bearer test-secret",
    "x-vercel-cron-schedule": "0 5 * * *",
  } }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).briefing.trigger_type, "cron");
  assert.equal(runs, 1);
});

test("sam nagłówek harmonogramu bez sekretu zwraca 401 i nie uruchamia pracy", async () => {
  let runs = 0;
  const handler = createMorningBriefingHandler({ secret: "test-secret", run: async () => { runs += 1; return {}; } });
  const response = await handler(new Request("http://localhost/api/cron/morning", { headers: { "x-vercel-cron-schedule": "0 5 * * *" } }));
  assert.equal(response.status, 401);
  assert.equal(runs, 0);
});

test("brak skonfigurowanego sekretu zwraca 401 i blokuje pracę", async () => {
  let runs = 0;
  const handler = createMorningBriefingHandler({ run: async () => { runs += 1; } });
  const response = await handler(new Request("http://localhost/api/cron/morning", { headers: { authorization: "Bearer anything" } }));
  assert.equal(response.status, 401);
  assert.equal(runs, 0);
});

test("RSS zachowuje rzeczywiste tytuły, datę, źródło i link; pomija starsze wiadomości", () => {
  const now = new Date("2026-12-07T10:00:00.000Z");
  const xml = `<rss><channel>
    <item><title><![CDATA[AI w małej firmie &amp; nowe narzędzia]]></title><link>https://news.example/1</link><pubDate>Mon, 07 Dec 2026 08:00:00 GMT</pubDate><source>Przykładowe Źródło</source></item>
    <item><title>Stary artykuł</title><link>https://news.example/old</link><pubDate>Sun, 29 Nov 2026 08:00:00 GMT</pubDate><source>Archiwum</source></item>
  </channel></rss>`;
  assert.deepEqual(parseGoogleNewsRss(xml, now), [{
    title: "AI w małej firmie & nowe narzędzia",
    publishedAt: "2026-12-07T08:00:00.000Z",
    source: "Przykładowe Źródło",
    url: "https://news.example/1",
  }]);
});

test("briefing ma wymagane pola, sekcje i źródła; brak źródeł nie przerywa przygotowania", () => {
  const summary = "Pogoda w Warszawie została pobrana. Kurs EUR pochodzi z NBP. Kurs USD pochodzi z NBP. Nie znaleziono wiadomości z ostatnich dni.";
  const withoutSources = createMorningBriefing({ summary, weather: "Brak danych pogodowych.", eurPln: "Brak danych.", usdPln: "Brak danych.", sources: [], trigger_type: "ręcznie" });
  assert.ok(withoutSources);
  assert.equal(withoutSources.status, "ok");
  assert.equal(withoutSources.trigger_type, "ręcznie");
  assert.match(withoutSources.content, /Brak wiadomości z ostatnich 7 dni/);
  assert.deepEqual(withoutSources.sources, []);
  assert.equal(formatWeatherResult({ error: "service unavailable" }), "Brak danych pogodowych.");
  assert.equal(formatRateResult({ error: "not found" }), "Brak danych.");
  assert.equal(createMorningBriefing({ summary: "Za krótkie.", weather: "-", eurPln: "-", usdPln: "-", sources: [], trigger_type: "ręcznie" }), null);
});

test("historia nie wykonuje odczytu Supabase przed potwierdzeniem użytkownika", async () => {
  let reads = 0;
  const result = await loadBriefingsHistory({
    getUser: async () => null,
    read: async () => { reads += 1; return { data: [], error: null }; },
  });
  assert.deepEqual(result, { kind: "unauthorized" });
  assert.equal(reads, 0);
});

test("historia pobiera dane po autoryzacji i ogranicza wynik do 20", async () => {
  let userChecked = false;
  let readCount = 0;
  const data = Array.from({ length: 25 }, (_, id) => ({ id, created_at: "2026-12-07T08:00:00.000Z", content: `Briefing ${id}`, status: "ok", trigger_type: "cron", sources: [] }));
  const result = await loadBriefingsHistory({
    getUser: async () => { userChecked = true; return { id: "verified-user" }; },
    read: async () => { assert.equal(userChecked, true); readCount += 1; return { data, error: null }; },
  });
  assert.equal(result.kind, "ok");
  assert.equal(result.records.length, 20);
  assert.equal(readCount, 1);
});

test("błąd odczytu historii daje kontrolowany stan błędu", async () => {
  const result = await loadBriefingsHistory({
    getUser: async () => ({ id: "verified-user" }),
    read: async () => ({ data: null, error: new Error("offline") }),
  });
  assert.deepEqual(result, { kind: "error" });
});

test("vercel.json wskazuje wymagany endpoint i harmonogram", async () => {
  const configPath = fileURLToPath(new URL("../../vercel.json", import.meta.url));
  const config = JSON.parse(await readFile(configPath, "utf8"));
  assert.deepEqual(config.crons, [{ path: "/api/cron/morning", schedule: "0 5 * * *" }]);
});

test("ID automatycznego briefingu jest stałe dla dnia w Warszawie", () => {
  assert.equal(createMorningCronEventId(new Date("2026-12-08T04:30:00.000Z")), "cron:morning:2026-12-08");
  assert.equal(createMorningCronEventId(new Date("2026-12-08T23:30:00.000Z")), "cron:morning:2026-12-09");
});

test("drugi harmonogram tego samego dnia nie generuje drugiego briefingu", async () => {
  const eventId = createMorningCronEventId(new Date("2026-12-08T04:30:00.000Z"));
  const reservations = new Set();
  let generations = 0;
  const dependencies = {
    reserve: async (id) => { if (reservations.has(id)) return false; reservations.add(id); return true; },
    generate: async () => { generations += 1; return "raport"; },
    complete: async () => true,
    fail: async () => {},
  };
  assert.equal((await executeScheduledBriefing(eventId, dependencies)).kind, "complete");
  assert.equal((await executeScheduledBriefing(eventId, dependencies)).kind, "duplicate");
  assert.equal(generations, 1);
});

test("równoczesne harmonogramy dla tego samego dnia rezerwują tylko jeden event", async () => {
  const reservations = new Set();
  let generations = 0;
  let completions = 0;
  const dependencies = {
    reserve: async (id) => { if (reservations.has(id)) return false; reservations.add(id); return true; },
    generate: async () => { generations += 1; await new Promise((resolve) => setTimeout(resolve, 10)); return "raport"; },
    complete: async () => { completions += 1; return true; },
    fail: async () => {},
  };
  const results = await Promise.all([
    executeScheduledBriefing("cron:morning:2026-12-08", dependencies),
    executeScheduledBriefing("cron:morning:2026-12-08", dependencies),
  ]);
  assert.equal(results.filter((result) => result.kind === "duplicate").length, 1);
  assert.equal(generations, 1);
  assert.equal(completions, 1);
});

test("błąd generowania oznacza rezerwację jako nieudaną, a nie ukończoną", async () => {
  let failures = 0;
  const result = await executeScheduledBriefing("cron:morning:2026-12-08", {
    reserve: async () => true,
    generate: async () => { throw new Error("provider error"); },
    complete: async () => { assert.fail("Nie wolno oznaczać nieudanego raportu jako ukończonego."); },
    fail: async () => { failures += 1; },
  });
  assert.equal(result.kind, "failed");
  assert.equal(failures, 1);
});
