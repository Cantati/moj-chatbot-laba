import assert from "node:assert/strict";
import test from "node:test";
import {
  collectMissionReportSources,
  createMissionReport,
  executeMissionReport,
  parseMissionReportRequest,
  validateMissionReportContent,
} from "./mission-report.ts";

const validReport = {
  summary: "Pierwsze zdanie raportu. Drugie zdanie podsumowania. Trzecie zdanie podsumowania.",
  keyInformation: ["Fakt jeden.", "Fakt dwa.", "Fakt trzy.", "Fakt cztery."],
  conclusions: ["Wniosek pierwszy.", "Wniosek drugi."],
};

test("validates report topic and its 200 character limit", () => {
  assert.deepEqual(parseMissionReportRequest({ topic: " Rynek energii " }), { success: true, topic: "Rynek energii" });
  assert.equal(parseMissionReportRequest({ topic: "x".repeat(201) }).status, 413);
  assert.equal(parseMissionReportRequest({ topic: "  " }).success, false);
  assert.equal(parseMissionReportRequest({ topic: "Temat", userId: "forged" }).success, false);
});

test("validates exactly three summary sentences and required point counts", () => {
  assert.deepEqual(validateMissionReportContent(validReport), validReport);
  assert.equal(validateMissionReportContent({ ...validReport, summary: "Tylko dwa zdania. To drugie." }), null);
  assert.equal(validateMissionReportContent({ ...validReport, keyInformation: ["Za mało."] }), null);
  assert.equal(validateMissionReportContent({ ...validReport, conclusions: ["Tylko jeden."] }), null);
  assert.equal(validateMissionReportContent({ ...validReport, extraLinks: ["https://fake.example"] }), null);
});

test("collects only valid URL sources returned in the search source format and deduplicates", () => {
  const sources = collectMissionReportSources([
    { type: "source", sourceType: "url", url: "https://example.com/a", title: "Źródło A" },
    { type: "source", sourceType: "url", url: "https://example.com/a", title: "Duplikat" },
    { type: "source", sourceType: "url", url: "javascript:alert(1)", title: "Niebezpieczne" },
    { type: "tool-result", sourceType: "url", url: "https://model.example", title: "Nie jest źródłem" },
    { type: "source", sourceType: "url", url: "not a URL", title: "Błędny adres" },
  ]);
  assert.deepEqual(sources, [{ title: "Źródło A", url: "https://example.com/a" }]);
});

test("does not return model facts when search produced no valid sources", () => {
  const report = createMissionReport(validReport, []);
  assert.equal(report?.hasSources, false);
  assert.equal(report?.summary, null);
  assert.deepEqual(report?.keyInformation, []);
  assert.deepEqual(report?.sources, []);
});

test("creates a report whose clickable links come only from search sources", () => {
  const report = createMissionReport(validReport, [
    { type: "source", sourceType: "url", url: "https://news.example/article", title: "Artykuł" },
  ]);
  assert.equal(report?.hasSources, true);
  assert.deepEqual(report?.sources, [{ title: "Artykuł", url: "https://news.example/article" }]);
});

test("returns Polish controlled errors when generation or structured validation fails", async () => {
  assert.deepEqual(await executeMissionReport(async () => { throw new Error("provider error"); }), {
    success: false,
    error: "Nie udało się przygotować raportu. Spróbuj ponownie.",
  });
  assert.deepEqual(await executeMissionReport(async () => ({ output: {}, sources: [{ type: "source", sourceType: "url", url: "https://example.com" }] })), {
    success: false,
    error: "Wynik raportu nie przeszedł walidacji. Spróbuj ponownie.",
  });
});
