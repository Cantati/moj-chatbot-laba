import assert from "node:assert/strict";
import test from "node:test";
import {
  executeMeetingIntelligence,
  meetingIntelligenceGenerationSchema,
  parseMeetingIntelligenceRequest,
  validateMeetingIntelligenceOutput,
} from "./meeting-intelligence.ts";
import { formatMeetingIntelligenceReport } from "./meeting-intelligence-format.ts";

const notes = "Ustaliliśmy, że uruchomimy pilotaż. Anna przygotuje plan do piątku. Brak zatwierdzonego budżetu blokuje start.";
const validOutput = {
  status: "ready",
  clarificationMessage: "",
  executiveSummary: "Spotkanie dotyczyło pilotażu. Ustalono uruchomienie pilotażu. Omówiono przygotowanie planu i budżet.",
  summaryEvidence: ["Ustaliliśmy, że uruchomimy pilotaż."],
  decisions: [{ text: "Ustaliliśmy, że uruchomimy pilotaż.", evidence: "Ustaliliśmy, że uruchomimy pilotaż." }],
  actionItems: [{ task: "Przygotować plan.", owner: "Anna", deadline: "do piątku", statusNotes: "Nie podano", evidence: "Anna przygotuje plan do piątku." }],
  openQuestions: [{ text: "Jaki budżet zostanie zatwierdzony?", evidence: "Brak zatwierdzonego budżetu blokuje start." }],
  risksAndBlockers: [{ type: "blocker", description: "Budżet nie jest zatwierdzony.", evidence: "Brak zatwierdzonego budżetu blokuje start." }],
  recommendedNextSteps: ["Ustalić osobę zatwierdzającą budżet."],
};

test("generation JSON Schema keeps the full shape but omits provider-side bounds and draft marker", async () => {
  const schema = await meetingIntelligenceGenerationSchema.jsonSchema;
  assert.equal(schema.$schema, undefined);
  assert.deepEqual(schema.required, [
    "status", "clarificationMessage", "executiveSummary", "summaryEvidence", "decisions",
    "actionItems", "openQuestions", "risksAndBlockers", "recommendedNextSteps",
  ]);

  const forbidden = new Set(["minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "pattern"]);
  const inspect = (node) => {
    if (!node || typeof node !== "object") return;
    for (const key of forbidden) assert.equal(key in node, false, `unexpected ${key}`);
    if (node.type === "object") {
      assert.equal(node.additionalProperties, false);
      for (const child of Object.values(node.properties ?? {})) inspect(child);
    }
    if (node.items) inspect(node.items);
  };
  inspect(schema);

  assert.deepEqual(schema.properties.status.enum, ["ready", "needs_clarification"]);
  assert.deepEqual(schema.properties.risksAndBlockers.items.properties.type.enum, ["blocker", "risk"]);
  assert.deepEqual(schema.properties.actionItems.items.required, ["task", "owner", "deadline", "statusNotes", "evidence"]);
});

test("validates empty, malformed, too short, too long, and sufficient input", () => {
  assert.equal(parseMeetingIntelligenceRequest({ notes: "  " }).success, false);
  assert.equal(parseMeetingIntelligenceRequest({ notes: "Krótko." }).status, 422);
  assert.equal(parseMeetingIntelligenceRequest({ notes: "x".repeat(20_001) }).status, 413);
  assert.equal(parseMeetingIntelligenceRequest({ notes, userId: "forged" }).success, false);
  assert.deepEqual(parseMeetingIntelligenceRequest({ notes }), { success: true, notes });
});

test("validates report structure and exact evidence for decisions and action items", () => {
  const result = validateMeetingIntelligenceOutput(validOutput, notes);
  assert.equal(result?.status, "ready");
  assert.deepEqual(result?.decisions, validOutput.decisions);
  assert.equal(result?.actionItems[0].owner, "Anna");
  assert.equal(result?.actionItems[0].deadline, "do piątku");
  assert.equal(validateMeetingIntelligenceOutput({ ...validOutput, decisions: "nie lista" }, notes), null);
});

test("fills missing or unsupported owner and deadline with Nie podano", () => {
  const withoutOwner = structuredClone(validOutput);
  withoutOwner.actionItems[0].owner = "Nie podano";
  withoutOwner.actionItems[0].deadline = "Nie podano";
  const result = validateMeetingIntelligenceOutput(withoutOwner, notes);
  assert.equal(result?.actionItems[0].owner, "Nie podano");
  assert.equal(result?.actionItems[0].deadline, "Nie podano");

  const inventedOwner = structuredClone(validOutput);
  inventedOwner.actionItems[0].owner = "Piotr";
  const sanitized = validateMeetingIntelligenceOutput(inventedOwner, notes);
  assert.equal(sanitized?.actionItems[0].owner, "Nie podano");
});

test("full Zod contract still rejects output that exceeds its server-side array limit", async () => {
  const tooManyActions = {
    ...validOutput,
    actionItems: Array.from({ length: 31 }, (_, index) => ({
      task: `Zadanie ${index + 1}`,
      owner: "Nie podano",
      deadline: "Nie podano",
      statusNotes: "Nie podano",
      evidence: "Anna przygotuje plan do piątku.",
    })),
  };
  const result = await executeMeetingIntelligence(notes, async () => tooManyActions);
  assert.deepEqual(result, {
    success: false,
    error: "Wynik analizy nie przeszedł walidacji. Spróbuj ponownie.",
  });
});

test("rejects proposals and unconfirmed statements as decisions", () => {
  const proposal = structuredClone(validOutput);
  proposal.decisions = [
    { text: "Rozważyć pilotaż.", evidence: "Możemy rozważyć pilotaż." },
    { text: "Budżet zatwierdzony.", evidence: "Nie podjęto decyzji o budżecie." },
  ];
  const result = validateMeetingIntelligenceOutput(proposal, notes + " Możemy rozważyć pilotaż. Nie podjęto decyzji o budżecie.");
  assert.deepEqual(result?.decisions, []);
});

test("keeps the explicit publication decision and rejects the proposed 3000 PLN budget across eight meeting points", async () => {
  const publicationDecision = "Podjęto decyzję, że strona zostanie opublikowana dopiero po otrzymaniu zdjęć i zatwierdzeniu wszystkich tekstów.";
  const budgetEvidence = "Zaproponowano budżet reklamowy 3000 zł; decyzji o budżecie nie podjęto.";
  const meetingNotes = [
    "1. Celem spotkania było przygotowanie publikacji strony kampanii.",
    publicationDecision,
    "3. Ola przygotuje wersję strony do publikacji do 11 grudnia 2026.",
    "4. Kasia przygotuje listę partnerów do kampanii.",
    budgetEvidence,
    "6. Otwarte pozostaje pytanie, czy publikować informacje również na Instagramie.",
    "7. Zespół sprawdzi widok mobilny przed publikacją.",
    "8. Kolejne spotkanie odbędzie się po zebraniu materiałów.",
  ].join("\n");
  const output = {
    ...validOutput,
    executiveSummary: "Spotkanie dotyczyło przygotowania publikacji strony. Ustalono warunek publikacji po otrzymaniu materiałów. Omówiono budżet, zadania i kanały komunikacji.",
    summaryEvidence: [publicationDecision],
    decisions: [
      { text: "Publikacja strony wymaga zdjęć i zatwierdzenia treści.", evidence: publicationDecision },
      { text: "Zatwierdzono budżet reklamowy 3000 zł.", evidence: budgetEvidence },
    ],
    actionItems: [
      {
        task: "Przygotować wersję strony do publikacji.",
        owner: "Ola",
        deadline: "11 grudnia 2026",
        statusNotes: "Nie podano",
        evidence: "Ola przygotuje wersję strony do publikacji do 11 grudnia 2026.",
      },
      {
        task: "Przygotować listę partnerów do kampanii.",
        owner: "Kasia",
        deadline: "Nie podano",
        statusNotes: "Nie podano",
        evidence: "Kasia przygotuje listę partnerów do kampanii.",
      },
    ],
    openQuestions: [{
      text: "Czy publikować informacje również na Instagramie?",
      evidence: "Otwarte pozostaje pytanie, czy publikować informacje również na Instagramie.",
    }],
  };

  const result = validateMeetingIntelligenceOutput(output, meetingNotes);
  assert.equal(result?.decisions.length, 1);
  assert.equal(result?.decisions[0].text, publicationDecision);
  assert.equal(result?.decisions.some((decision) => decision.text.includes("3000 zł")), false);
  assert.equal(result?.actionItems[0].owner, "Ola");
  assert.equal(result?.actionItems[0].deadline, "11 grudnia 2026");
  assert.equal(result?.actionItems[1].owner, "Kasia");
  assert.equal(result?.actionItems[1].deadline, "Nie podano");
  assert.equal(result?.openQuestions[0].text, "Czy publikować informacje również na Instagramie?");

  const executed = await executeMeetingIntelligence(meetingNotes, async () => output);
  assert.equal(executed.success, true);
  if (!executed.success) return;
  const displayedText = formatMeetingIntelligenceReport(executed.report);
  assert.ok(displayedText.includes(publicationDecision));
  assert.ok(displayedText.includes("Przygotować wersję strony do publikacji."));
  assert.ok(displayedText.includes("| Ola | 11 grudnia 2026 | Nie podano |"));
  assert.ok(displayedText.includes("| Kasia | Nie podano | Nie podano |"));
  assert.ok(displayedText.includes("Czy publikować informacje również na Instagramie?"));
  assert.equal(displayedText.includes("Zatwierdzono budżet reklamowy 3000 zł."), false);
});

test("rejects invented, proposed, discussed, deferred, and explicitly undecided decisions", () => {
  const sourceQuotes = [
    "Omówiono publikację strony, ale nie podjęto decyzji.",
    "Zaproponowano budżet reklamowy 3000 zł.",
    "Podjęto decyzję o odroczeniu publikacji strony do przyszłego tygodnia.",
    "We decided to defer the decision on publication until next week.",
    "Nie podjęto decyzji o wyborze dostawcy.",
  ];
  const sourceNotes = `${notes} ${sourceQuotes.join(" ")}`;
  const output = {
    ...validOutput,
    decisions: sourceQuotes.map((evidence, index) => ({
      text: ["Stronę zatwierdzono.", "Budżet zatwierdzono.", "Stronę opublikowano.", "Publikację przełożono.", "Wybrano dostawcę."][index],
      evidence,
    })),
  };

  const result = validateMeetingIntelligenceOutput(output, sourceNotes);
  assert.deepEqual(result?.decisions, []);
});

test("accepts empty model decisions and actions even when the eight source points contain them", async () => {
  const publicationDecision = "Podjęto decyzję, że strona zostanie opublikowana dopiero po otrzymaniu zdjęć i zatwierdzeniu wszystkich tekstów.";
  const meetingNotes = [
    "1. Celem spotkania było przygotowanie publikacji strony kampanii.",
    publicationDecision,
    "3. Ola przygotuje wersję strony do publikacji do 11 grudnia 2026.",
    "4. Kasia przygotuje listę partnerów do kampanii.",
    "5. Zaproponowano budżet reklamowy 3000 zł; decyzji o budżecie nie podjęto.",
    "6. Otwarte pozostaje pytanie, czy publikować informacje również na Instagramie.",
    "7. Zespół sprawdzi widok mobilny przed publikacją.",
    "8. Kolejne spotkanie odbędzie się po zebraniu materiałów.",
  ].join("\n");
  const modelOutput = {
    ...validOutput,
    summaryEvidence: [publicationDecision],
    decisions: [],
    actionItems: [],
  };

  const result = await executeMeetingIntelligence(meetingNotes, async () => modelOutput);
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.deepEqual(result.report.decisions, []);
  assert.deepEqual(result.report.actionItems, []);
  const displayedText = formatMeetingIntelligenceReport(result.report);
  assert.ok(displayedText.includes("Nie ustalono"));
  assert.ok(displayedText.includes("Brak danych"));
});

test("drops decisions, questions, risks, and actions whose evidence is absent from input", () => {
  const unsupported = structuredClone(validOutput);
  unsupported.decisions.push({ text: "Zakup zatwierdzony.", evidence: "Zatwierdzono zakup laptopów." });
  unsupported.actionItems.push({ task: "Zamówić sprzęt.", owner: "Piotr", deadline: "jutro", statusNotes: "W toku", evidence: "Piotr zamówi sprzęt jutro." });
  unsupported.openQuestions.push({ text: "Kto podpisze umowę?", evidence: "Kto podpisze umowę?" });
  unsupported.risksAndBlockers.push({ type: "risk", description: "Ryzyko opóźnienia.", evidence: "Harmonogram może się opóźnić." });
  const result = validateMeetingIntelligenceOutput(unsupported, notes);
  assert.equal(result?.decisions.length, 1);
  assert.equal(result?.actionItems.length, 1);
  assert.equal(result?.openQuestions.length, 1);
  assert.equal(result?.risksAndBlockers.length, 1);
});

test("requests clarification rather than returning invented report sections for unclear notes", () => {
  const unclear = { ...validOutput, status: "needs_clarification", clarificationMessage: "Doprecyzuj cel spotkania." };
  const result = validateMeetingIntelligenceOutput(unclear, notes);
  assert.equal(result?.status, "needs_clarification");
  assert.deepEqual(result?.decisions, []);
  assert.deepEqual(result?.actionItems, []);
});

test("formats all six sections as readable copyable text", () => {
  const result = validateMeetingIntelligenceOutput(validOutput, notes);
  assert.ok(result);
  const text = formatMeetingIntelligenceReport(result);
  for (const section of ["EXECUTIVE SUMMARY", "DECISIONS MADE", "ACTION ITEMS", "OPEN QUESTIONS", "RISKS & BLOCKERS", "RECOMMENDED NEXT STEPS"]) {
    assert.ok(text.includes(section));
  }
  assert.ok(text.includes("| Anna | do piątku |"));
});

test("shows Brak danych and Nie ustalono for sections without source information", () => {
  const sparse = structuredClone(validOutput);
  sparse.decisions = [];
  sparse.actionItems = [];
  sparse.openQuestions = [];
  sparse.risksAndBlockers = [];
  sparse.recommendedNextSteps = [];
  const report = validateMeetingIntelligenceOutput(sparse, notes);
  assert.ok(report);
  const text = formatMeetingIntelligenceReport(report);
  assert.ok(text.includes("Nie ustalono"));
  assert.ok(text.includes("Brak danych"));
});

test("returns controlled Polish errors for generation and validation failures", async () => {
  assert.deepEqual(await executeMeetingIntelligence(notes, async () => { throw new Error("provider error"); }), {
    success: false,
    error: "Nie udało się przeanalizować notatek. Spróbuj ponownie.",
  });
  assert.deepEqual(await executeMeetingIntelligence(notes, async () => ({ ...validOutput, decisions: "wrong" })), {
    success: false,
    error: "Wynik analizy nie przeszedł walidacji. Spróbuj ponownie.",
  });
});

test("diagnostics expose only safe stages, allowlisted codes, and numeric status", async () => {
  const events = [];
  const result = await executeMeetingIntelligence(notes, async () => {
    const error = new Error("PRIVATE_NOTE_AND_API_KEY_MUST_NOT_APPEAR");
    error.statusCode = 429;
    error.code = "PRIVATE_PROVIDER_RESPONSE";
    throw error;
  }, (event) => events.push(event));

  assert.equal(result.success, false);
  assert.deepEqual(events, [
    { stage: "generateText", outcome: "started" },
    { stage: "generateText", outcome: "failed", category: "model", status: 429, code: "GENERATION_FAILED" },
  ]);
  assert.equal(JSON.stringify(events).includes("PRIVATE_NOTE_AND_API_KEY_MUST_NOT_APPEAR"), false);
  assert.equal(JSON.stringify(events).includes("PRIVATE_PROVIDER_RESPONSE"), false);
});

test("diagnostics distinguish structured output, Zod, and evidence checks", async () => {
  const events = [];
  await executeMeetingIntelligence(notes, async () => validOutput, (event) => events.push(event));

  assert.deepEqual(events.map(({ stage, outcome }) => [stage, outcome]), [
    ["generateText", "started"],
    ["generateText", "passed"],
    ["output_object", "passed"],
    ["zod_validation", "started"],
    ["zod_validation", "passed"],
    ["quote_verification", "started"],
    ["quote_verification", "passed"],
    ["filtering", "passed"],
    ["final_report", "passed"],
  ]);
  assert.deepEqual(events.find((event) => event.stage === "output_object").counts, { decisions: 1, actionItems: 1 });
  assert.deepEqual(events.find((event) => event.stage === "zod_validation" && event.counts).counts, { decisions: 1, actionItems: 1 });
  assert.deepEqual(events.find((event) => event.stage === "filtering").counts, { decisions: 1, actionItems: 1 });
  assert.deepEqual(events.find((event) => event.stage === "final_report").counts, { decisions: 1, actionItems: 1 });
});

test("diagnostics count only numeric element totals and fixed rejection reasons", async () => {
  const proposalEvidence = "Możemy rozważyć pilotaż.";
  const absentEvidence = "Piotr zamówi sprzęt jutro.";
  const confirmedButParaphrasedEvidence = "Ustalono zgodę na pilotaż.";
  const output = {
    ...validOutput,
    decisions: [
      ...validOutput.decisions,
      { text: proposalEvidence, evidence: proposalEvidence },
      { text: "Zakup zatwierdzony.", evidence: "Zatwierdzono zakup laptopów." },
      { text: "Zgoda na pilotaż.", evidence: confirmedButParaphrasedEvidence },
    ],
    actionItems: [
      ...validOutput.actionItems,
      { task: "Zamówić sprzęt.", owner: "Piotr", deadline: "jutro", statusNotes: "W toku", evidence: absentEvidence },
      { task: "Zamówić sprzęt.", owner: "Nie podano", deadline: "Nie podano", statusNotes: "Nie podano", evidence: "Anna przygotuje plan do piątku." },
    ],
  };
  const events = [];
  const result = await executeMeetingIntelligence(notes + ` ${proposalEvidence} ${confirmedButParaphrasedEvidence}`, async () => output, (event) => events.push(event));

  assert.equal(result.success, true);
  assert.deepEqual(events.find((event) => event.stage === "output_object").counts, { decisions: 4, actionItems: 3 });
  assert.deepEqual(events.find((event) => event.stage === "zod_validation" && event.counts).counts, { decisions: 4, actionItems: 3 });
  assert.deepEqual(events.find((event) => event.stage === "filtering").counts, { decisions: 2, actionItems: 1 });
  assert.deepEqual(events.find((event) => event.stage === "filtering").rejections, {
    decisionEvidenceNotInInput: 1,
    decisionNotConfirmed: 1,
    actionEvidenceNotInInput: 1,
    actionTaskNotSupported: 1,
  });
  assert.deepEqual(events.find((event) => event.stage === "filtering").adjustments, { decisionTextReplacedWithEvidence: 1 });
  assert.deepEqual(events.find((event) => event.stage === "final_report").counts, { decisions: 2, actionItems: 1 });
  const serializedEvents = JSON.stringify(events);
  for (const privateValue of [notes, proposalEvidence, absentEvidence, confirmedButParaphrasedEvidence, "Anna", "Piotr", "pilotaż"]) {
    assert.equal(serializedEvents.includes(privateValue), false);
  }
});
