import assert from "node:assert/strict";
import test from "node:test";
import {
  collectComparisonSources,
  createCompanyComparison,
  executeCompanyComparison,
  parseCompanyComparisonRequest,
} from "./company-comparison.ts";

const companies = ["Duolingo", "Babbel", "Busuu"];
const criteria = ["cena miesięczna w Polsce", "liczba języków", "czy jest wersja darmowa"];
const sources = [
  { type: "source", sourceType: "url", url: "https://duo.example/pricing", title: "Duolingo — plany" },
  { type: "source", sourceType: "url", url: "https://babbel.example/plans", title: "Babbel — plany" },
  { type: "source", sourceType: "url", url: "https://busuu.example/pricing", title: "Busuu — ceny" },
];
const output = {
  companies: companies.map((name, companyIndex) => ({
    name,
    values: criteria.map((criterion, criterionIndex) => ({
      criterion,
      value: `${name} — wartość ${criterionIndex + 1}`,
      sourceTitles: [sources[companyIndex].title],
    })),
  })),
  recommendation: "firm_2",
  justification: "Z danych dla wspólnych kryteriów wynika przewaga Babbel.",
};

test("validates three distinct companies and between two and five criteria", () => {
  assert.deepEqual(parseCompanyComparisonRequest({ companies, criteria }), { success: true, companies, criteria });
  assert.equal(parseCompanyComparisonRequest({ companies: companies.slice(0, 2), criteria }).success, false);
  assert.equal(parseCompanyComparisonRequest({ companies: ["Duolingo", "Duolingo", "Busuu"], criteria }).success, false);
  assert.equal(parseCompanyComparisonRequest({ companies, criteria: ["jedno"] }).success, false);
  assert.equal(parseCompanyComparisonRequest({ companies, criteria: Array.from({ length: 6 }, (_, index) => `kryterium ${index}`) }).success, false);
  assert.equal(parseCompanyComparisonRequest({ companies, criteria, userId: "spoof" }).success, false);
});

test("builds one table row per requested criterion and identical columns for all three companies", () => {
  const result = createCompanyComparison(output, sources, companies, criteria);
  assert.deepEqual(result?.companies, companies);
  assert.deepEqual(result?.rows.map((row) => row.criterion), criteria);
  assert.equal(result?.rows.length, criteria.length);
  assert.ok(result?.rows.every((row) => row.cells.length === 3));
});

test("rejects malformed or reordered structured table data", () => {
  assert.equal(createCompanyComparison({ ...output, companies: output.companies.slice(0, 2) }, sources, companies, criteria), null);
  assert.equal(createCompanyComparison({ ...output, companies: [{ ...output.companies[0], values: output.companies[0].values.slice(1) }, ...output.companies.slice(1)] }, sources, companies, criteria), null);
  assert.equal(createCompanyComparison({ ...output, companies: [{ ...output.companies[0], name: "Inna firma" }, ...output.companies.slice(1)] }, sources, companies, criteria), null);
});

test("uses only actual safe search sources and exact source titles for factual cells", () => {
  const result = createCompanyComparison(output, [
    ...sources,
    { type: "tool-result", sourceType: "url", url: "https://fake.example", title: "Fałszywy wynik" },
    { type: "source", sourceType: "url", url: "javascript:alert(1)", title: "Niebezpieczne" },
  ], companies, criteria);
  assert.equal(result?.sources.length, 3);
  assert.ok(result?.rows.every((row) => row.cells.every((cell) => cell.sources.length === 1)));
  const unsupported = structuredClone(output);
  unsupported.companies[0].values[0].sourceTitles = ["Wymyślone źródło"];
  const filtered = createCompanyComparison(unsupported, sources, companies, criteria);
  assert.equal(filtered?.rows[0].cells[0].value, "brak danych");
  assert.deepEqual(filtered?.rows[0].cells[0].sources, []);
});

test("returns exact brak danych and suppresses recommendation when common evidence is insufficient", () => {
  const sparse = structuredClone(output);
  sparse.companies.forEach((company) => {
    company.values[1].value = "brak danych";
    company.values[1].sourceTitles = [];
    company.values[2].value = "brak danych";
    company.values[2].sourceTitles = [];
  });
  const result = createCompanyComparison(sparse, sources, companies, criteria);
  assert.ok(result?.rows.flatMap((row) => row.cells).filter((cell) => cell.value === "brak danych").length > 0);
  assert.equal(result?.recommendation, null);
  assert.match(result?.justification ?? "", /nie rekomenduję żadnej firmy/);
});

test("normalizes model no-data responses to the required exact phrase", () => {
  const noData = structuredClone(output);
  noData.companies[0].values[0].value = "Brak danych";
  noData.companies[0].values[0].sourceTitles = [];
  const result = createCompanyComparison(noData, sources, companies, criteria);
  assert.equal(result?.rows[0].cells[0].value, "brak danych");
});

test("only keeps valid search result URLs", () => {
  assert.deepEqual(collectComparisonSources([{ type: "source", sourceType: "url", url: "https://ok.example/path", title: "OK" }, { type: "source", sourceType: "url", url: "file:///private", title: "Nie" }]), [
    { title: "OK", url: "https://ok.example/path" },
  ]);
});

test("matches source titles when URL canonicalization adds a trailing slash", () => {
  const noSlashSources = sources.map((source, index) => ({ ...source, url: `https://${["duo", "babbel", "busuu"][index]}.example` }));
  const result = createCompanyComparison(output, noSlashSources, companies, criteria);
  assert.equal(result?.rows[0].cells[0].value, `${companies[0]} — wartość 1`);
  assert.equal(result?.rows[0].cells[0].sources[0].url, "https://duo.example/");
});

test("keeps a valid recommendation when shared evidence is sufficient", () => {
  const result = createCompanyComparison(output, sources, companies, criteria);
  assert.equal(result?.recommendation, "Babbel");
  assert.equal(result?.justification, output.justification);
});

test("returns a readable controlled error on provider failure or invalid output", async () => {
  assert.deepEqual(await executeCompanyComparison(async () => { throw new Error("provider error"); }, companies, criteria), {
    success: false,
    error: "Nie udało się porównać firm. Spróbuj ponownie.",
  });
  assert.deepEqual(await executeCompanyComparison(async () => ({ output: {}, sources }), companies, criteria), {
    success: false,
    error: "Wynik porównania nie przeszedł walidacji. Spróbuj ponownie.",
  });
});
