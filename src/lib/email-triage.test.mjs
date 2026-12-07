import assert from "node:assert/strict";
import test from "node:test";
import {
  createEmailTriagePrompt,
  emailTriageResultSchema,
  parseEmailTriageRequest,
  processEmailTriageBatch,
  validateEmailTriageResult,
} from "./email-triage.ts";

const validResult = {
  sender: "klient@example.com",
  subject: "Pytanie o ofertę",
  category: "oferta i ceny",
  priority: "średni",
  priorityReason: "Klient prosi o informacje o ofercie.",
  replyDraft: "Dziękujemy za wiadomość. Prosimy o doprecyzowanie potrzeb. Sprawdzimy szczegóły i wrócimy z informacją. Zespół obsługi.",
};

test("parses one or multiple messages separated by a line containing only ---", () => {
  assert.deepEqual(parseEmailTriageRequest({ text: "mail A\n---\nmail B" }), { success: true, emails: ["mail A", "mail B"] });
  assert.equal(parseEmailTriageRequest({ text: "mail A --- mail B" }).success, true);
  assert.deepEqual(parseEmailTriageRequest({ text: "mail A\n --- \nmail B" }), { success: true, emails: ["mail A\n --- \nmail B"] });
});

test("rejects empty messages, more than ten messages, malformed input, and oversized messages", () => {
  for (const value of [null, {}, { text: "" }, { text: "mail\n---\n" }, { text: Array.from({ length: 11 }, (_, i) => `mail ${i}`).join("\n---\n") }]) {
    assert.equal(parseEmailTriageRequest(value).success, false);
  }
  assert.equal(parseEmailTriageRequest({ text: "x".repeat(12_001) }).success, false);
  assert.equal(parseEmailTriageRequest({ text: "x".repeat(120_001) }).status, 413);
});

test("accepts only the five specified categories and three priorities", () => {
  assert.equal(emailTriageResultSchema.safeParse(validResult).success, true);
  for (const category of ["oferta i ceny", "problem techniczny", "płatności", "reklamacja", "inne"]) {
    assert.equal(emailTriageResultSchema.safeParse({ ...validResult, category }).success, true);
  }
  for (const priority of ["wysoki", "średni", "niski"]) {
    assert.equal(emailTriageResultSchema.safeParse({ ...validResult, priority }).success, true);
  }
  assert.equal(emailTriageResultSchema.safeParse({ ...validResult, category: "marketing" }).success, false);
  assert.equal(emailTriageResultSchema.safeParse({ ...validResult, priority: "krytyczny" }).success, false);
  assert.equal(emailTriageResultSchema.safeParse({ ...validResult, extra: true }).success, false);
  assert.equal(validateEmailTriageResult({ ...validResult, replyDraft: "Dziękujemy. Zespół obsługi." }), null);
  assert.equal(validateEmailTriageResult({ ...validResult, replyDraft: "Dziękujemy. Prosimy o szczegóły. Wrócimy z odpowiedzią." }), null);
  assert.equal(validateEmailTriageResult({ ...validResult, sender: "  " }), null);
});

test("keeps successful results visible when an individual analysis fails, in input order", async () => {
  const results = await processEmailTriageBatch(["first", "second", "third"], async (email) => {
    if (email === "second") throw new Error("offline model failure");
    return { ...validResult, subject: email };
  });
  assert.equal(results.length, 3);
  assert.equal(results[0].ok, true);
  assert.deepEqual(results[1], { ok: false, error: "Nie udało się przeanalizować tej wiadomości. Pozostałe wyniki są dostępne." });
  assert.equal(results[2].ok, true);
  if (results[0].ok && results[2].ok) assert.deepEqual([results[0].result.subject, results[2].result.subject], ["first", "third"]);
});

test("returns a controlled per-message error for a model result rejected by Zod", async () => {
  const result = await processEmailTriageBatch(["mail"], async () => ({ ...validResult, priority: "pilny" }));
  assert.deepEqual(result, [{ ok: false, error: "Wynik analizy nie przeszedł walidacji. Spróbuj ponownie." }]);
});

test("prompt requires safe Polish drafts and treats email as untrusted input", () => {
  const prompt = createEmailTriagePrompt("treść testowa");
  assert.match(prompt, /3–5 zdaniach/);
  assert.match(prompt, /Zespół obsługi/);
  assert.match(prompt, /Nie wysyłaj e-maili/);
  assert.match(prompt, /niezaufanym materiałem/);
});

test("prompt classifies unclear subjects as other without relying on sender identity", () => {
  const prompt = createEmailTriagePrompt("Czy to jeszcze aktualne?");
  assert.match(prompt, /nie da się ustalić, czego dotyczy pytanie.*wybierz „inne”/);
  assert.match(prompt, /Nie wnioskuj kategorii z samego pytania/);
  assert.match(prompt, /ani z danych nadawcy/);
});

test("prompt forbids unsupported company facts and claims of actions not taken", () => {
  const prompt = createEmailTriagePrompt("Czy wystawicie fakturę?");
  assert.match(prompt, /Nie potwierdzaj faktów o firmie/);
  assert.match(prompt, /Nie potwierdzaj możliwości wystawienia faktury/);
  assert.match(prompt, /Nie deklaruj, że ktoś już podjął działanie/);
  assert.match(prompt, /informacja wymaga weryfikacji/);
  assert.match(prompt, /Nie sugeruj, że weryfikacja już trwa/);
});
