import { z } from "zod";
import { jsonSchema } from "ai";

const MAX_NOTES_LENGTH = 20_000;
const MAX_EVIDENCE_LENGTH = 1_500;
const MISSING = "Nie podano";

export const meetingIntelligenceRequestSchema = z.strictObject({
  notes: z.string().trim().min(1).max(MAX_NOTES_LENGTH),
});

export const meetingIntelligenceOutputSchema = z.strictObject({
  status: z.enum(["ready", "needs_clarification"]),
  clarificationMessage: z.string().max(1_000),
  executiveSummary: z.string().max(4_000),
  summaryEvidence: z.array(z.string().min(1).max(MAX_EVIDENCE_LENGTH)).max(8),
  decisions: z.array(z.strictObject({
    text: z.string().min(1).max(1_000),
    evidence: z.string().min(1).max(MAX_EVIDENCE_LENGTH),
  })).max(20),
  actionItems: z.array(z.strictObject({
    task: z.string().min(1).max(1_000),
    owner: z.string().max(200),
    deadline: z.string().max(200),
    statusNotes: z.string().max(1_000),
    evidence: z.string().min(1).max(MAX_EVIDENCE_LENGTH),
  })).max(30),
  openQuestions: z.array(z.strictObject({
    text: z.string().min(1).max(1_000),
    evidence: z.string().min(1).max(MAX_EVIDENCE_LENGTH),
  })).max(20),
  risksAndBlockers: z.array(z.strictObject({
    type: z.enum(["blocker", "risk"]),
    description: z.string().min(1).max(1_000),
    evidence: z.string().min(1).max(MAX_EVIDENCE_LENGTH),
  })).max(20),
  recommendedNextSteps: z.array(z.string().min(1).max(1_000)).max(15),
});

// Schemat wysyłany do dostawcy nie zawiera limitów Zod. Pełne limity i reguły
// bezpieczeństwa nadal egzekwuje meetingIntelligenceOutputSchema po generowaniu.
export const meetingIntelligenceGenerationSchema = jsonSchema({
  type: "object",
  properties: {
    status: { type: "string", enum: ["ready", "needs_clarification"] },
    clarificationMessage: { type: "string" },
    executiveSummary: { type: "string" },
    summaryEvidence: { type: "array", items: { type: "string" } },
    decisions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          evidence: { type: "string" },
        },
        required: ["text", "evidence"],
        additionalProperties: false,
      },
    },
    actionItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          task: { type: "string" },
          owner: { type: "string" },
          deadline: { type: "string" },
          statusNotes: { type: "string" },
          evidence: { type: "string" },
        },
        required: ["task", "owner", "deadline", "statusNotes", "evidence"],
        additionalProperties: false,
      },
    },
    openQuestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          evidence: { type: "string" },
        },
        required: ["text", "evidence"],
        additionalProperties: false,
      },
    },
    risksAndBlockers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["blocker", "risk"] },
          description: { type: "string" },
          evidence: { type: "string" },
        },
        required: ["type", "description", "evidence"],
        additionalProperties: false,
      },
    },
    recommendedNextSteps: { type: "array", items: { type: "string" } },
  },
  required: [
    "status",
    "clarificationMessage",
    "executiveSummary",
    "summaryEvidence",
    "decisions",
    "actionItems",
    "openQuestions",
    "risksAndBlockers",
    "recommendedNextSteps",
  ],
  additionalProperties: false,
});

export type MeetingIntelligenceReport = z.infer<typeof meetingIntelligenceOutputSchema>;

export type MeetingIntelligenceDiagnosticEvent = {
  stage: "generateText" | "output_object" | "zod_validation" | "quote_verification" | "filtering" | "final_report";
  outcome: "started" | "passed" | "rejected" | "failed" | "skipped";
  category?: "model" | "structured_output" | "validation" | "evidence";
  status?: number;
  code?: "GENERATION_FAILED" | "OUTPUT_NOT_RECEIVED" | "ZOD_SCHEMA_REJECTED" | "EVIDENCE_NOT_CONFIRMED" | "UNEXPECTED_ERROR";
  counts?: { decisions?: number; actionItems?: number };
  rejections?: {
    decisionEvidenceNotInInput?: number;
    decisionNotConfirmed?: number;
    actionEvidenceNotInInput?: number;
    actionTaskNotSupported?: number;
    decisionSuppressedForClarification?: number;
    actionSuppressedForClarification?: number;
  };
  adjustments?: { decisionTextReplacedWithEvidence?: number };
};

type MeetingIntelligenceDiagnostic = (event: MeetingIntelligenceDiagnosticEvent) => void;

function emitDiagnostic(diagnostic: MeetingIntelligenceDiagnostic | undefined, event: MeetingIntelligenceDiagnosticEvent) {
  try {
    diagnostic?.(event);
  } catch {
    // Diagnostyka nie może wpływać na działanie misji.
  }
}

function safeHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object" || !("statusCode" in error)) return undefined;
  const status = error.statusCode;
  return typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
}

function outputArrayCount(value: unknown, key: "decisions" | "actionItems"): number | undefined {
  if (!value || typeof value !== "object" || !(key in value)) return undefined;
  const items = (value as Record<string, unknown>)[key];
  return Array.isArray(items) ? items.length : undefined;
}

function outputCounts(value: unknown): NonNullable<MeetingIntelligenceDiagnosticEvent["counts"]> {
  const decisions = outputArrayCount(value, "decisions");
  const actionItems = outputArrayCount(value, "actionItems");
  return {
    ...(decisions !== undefined ? { decisions } : {}),
    ...(actionItems !== undefined ? { actionItems } : {}),
  };
}

export function parseMeetingIntelligenceRequest(value: unknown) {
  const parsed = meetingIntelligenceRequestSchema.safeParse(value);
  if (!parsed.success) {
    const tooLong = parsed.error.issues.some((issue) => issue.code === "too_big");
    return {
      success: false as const,
      status: tooLong ? 413 : 400,
      error: tooLong ? "Notatki mogą mieć maksymalnie 20 000 znaków." : "Wklej notatki lub transkrypt spotkania.",
    };
  }
  const notes = parsed.data.notes;
  const words = notes.split(/\s+/u).filter(Boolean);
  if (notes.length < 30 || words.length < 5) {
    return {
      success: false as const,
      status: 422,
      error: "Notatki są zbyt krótkie. Uzupełnij je o cel spotkania, ustalenia lub konkretne działania.",
    };
  }
  return { success: true as const, notes };
}

function normalizeText(value: string) {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase();
}

function hasInputEvidence(notes: string, evidence: string) {
  const normalizedEvidence = normalizeText(evidence);
  return normalizedEvidence.length >= 8 && normalizeText(notes).includes(normalizedEvidence);
}

const PROPOSAL_LANGUAGE = /(?<![\p{L}\p{N}_])(?:propozycj\p{L}*|proponuj[eę]|proponujemy|zaproponowano|możemy|można|moglibyśmy|warto rozważyć|do rozważenia|rozważmy|sugeruj[eę]|sugerujemy|być może|może|maybe|could|might|propos(?:e|al|ed)|suggest(?:s|ed)?|consider(?:ing)?|potentially)(?![\p{L}\p{N}_])/iu;
const CONFIRMED_DECISION_LANGUAGE = /(?<![\p{L}\p{N}_])(?:ustalono|ustaliliśmy|zdecydowano|zdecydowaliśmy|podjęto decyzję|decyzja jest|zatwierdzono|zatwierdzamy|zaakceptowano|akceptujemy|uzgodniono|uzgodniliśmy|wybrano|wybieramy|we decided|decision is|approved|agreed|we agreed|selected)(?![\p{L}\p{N}_])/iu;
const NEGATED_DECISION_LANGUAGE = /(?<![\p{L}\p{N}_])(?:nie\s+(?:ustalon\p{L}*|ustaliliśmy|zdecydowan\p{L}*|zdecydowaliśmy|zatwierdzon\p{L}*|zatwierdzamy|podjęto decyzji|uzgodnion\p{L}*|zaakceptowan\p{L}*)|no decision|not decided|not approved|not agreed)(?![\p{L}\p{N}_])/iu;
const DEFERRED_DECISION_LANGUAGE = /(?<![\p{L}\p{N}_])(?:odrocz\p{L}*|odkład\p{L}*|odłoż\p{L}*|przesunięt\p{L}*)[\p{L}\s]{0,40}decyzj\p{L}*|decyzj\p{L}*[\p{L}\s]{0,40}(?:odrocz\p{L}*|odkład\p{L}*|odłoż\p{L}*|przesunięt\p{L}*)|(?:defer(?:red|ring)?|postpon(?:ed|ing))[\p{L}\s]{0,30}decision|decision[\p{L}\s]{0,30}(?:defer(?:red|ring)?|postpon(?:ed|ing))(?![\p{L}\p{N}_])/iu;

function hasConfirmedDecision(evidence: string) {
  return CONFIRMED_DECISION_LANGUAGE.test(evidence) &&
    !PROPOSAL_LANGUAGE.test(evidence) &&
    !NEGATED_DECISION_LANGUAGE.test(evidence) &&
    !DEFERRED_DECISION_LANGUAGE.test(evidence);
}

function fieldExistsInEvidence(value: string, evidence: string) {
  return value.trim() !== "" && normalizeText(evidence).includes(normalizeText(value));
}

function taskMatchesEvidence(task: string, evidence: string) {
  const taskWords = normalizeText(task).match(/[\p{L}\d]{4,}/gu) ?? [];
  const evidenceWords = normalizeText(evidence).match(/[\p{L}\d]{4,}/gu) ?? [];
  return taskWords.length > 0 && taskWords.every((word) => {
    const prefix = word.slice(0, Math.min(6, word.length));
    return evidenceWords.some((evidenceWord) => evidenceWord === word || evidenceWord.startsWith(prefix) || word.startsWith(evidenceWord.slice(0, Math.min(6, evidenceWord.length))));
  });
}

const EXPLICIT_BLOCKER_LANGUAGE = /\b(?:blokad[aąę]|blokuje|wstrzyman[ey]|nie może ruszyć|nie możemy kontynuować|brak dostępu|oczekuje na|blocked|blocking|cannot proceed|can't proceed|waiting for|blocked by)\b/iu;

const NEEDS_MORE_NOTES = "Nie można wyodrębnić potwierdzonych ustaleń. Uzupełnij notatki o cel spotkania, decyzje lub działania.";

export function validateMeetingIntelligenceOutput(
  value: unknown,
  notes: string,
  diagnostic?: MeetingIntelligenceDiagnostic,
): MeetingIntelligenceReport | null {
  emitDiagnostic(diagnostic, { stage: "zod_validation", outcome: "started" });
  const parsed = meetingIntelligenceOutputSchema.safeParse(value);
  if (!parsed.success) {
    emitDiagnostic(diagnostic, { stage: "zod_validation", outcome: "rejected", category: "validation", code: "ZOD_SCHEMA_REJECTED" });
    return null;
  }
  const output = parsed.data;
  emitDiagnostic(diagnostic, {
    stage: "zod_validation",
    outcome: "passed",
    category: "validation",
    counts: { decisions: output.decisions.length, actionItems: output.actionItems.length },
  });
  if (output.status === "needs_clarification") {
    emitDiagnostic(diagnostic, { stage: "quote_verification", outcome: "skipped", category: "evidence" });
    emitDiagnostic(diagnostic, {
      stage: "filtering",
      outcome: "passed",
      category: "evidence",
      counts: { decisions: 0, actionItems: 0 },
      rejections: {
        decisionSuppressedForClarification: output.decisions.length,
        actionSuppressedForClarification: output.actionItems.length,
      },
    });
    return {
      status: "needs_clarification",
      clarificationMessage: output.clarificationMessage.trim() || NEEDS_MORE_NOTES,
      executiveSummary: "",
      summaryEvidence: [],
      decisions: [],
      actionItems: [],
      openQuestions: [],
      risksAndBlockers: [],
      recommendedNextSteps: [],
    };
  }

  emitDiagnostic(diagnostic, { stage: "quote_verification", outcome: "started" });
  const summaryEvidence = output.summaryEvidence.filter((evidence) => hasInputEvidence(notes, evidence));
  if (!output.executiveSummary.trim() || summaryEvidence.length === 0) {
    emitDiagnostic(diagnostic, { stage: "quote_verification", outcome: "rejected", category: "evidence", code: "EVIDENCE_NOT_CONFIRMED" });
    return {
      status: "needs_clarification",
      clarificationMessage: NEEDS_MORE_NOTES,
      executiveSummary: "",
      summaryEvidence: [],
      decisions: [],
      actionItems: [],
      openQuestions: [],
      risksAndBlockers: [],
      recommendedNextSteps: [],
    };
  }
  emitDiagnostic(diagnostic, { stage: "quote_verification", outcome: "passed", category: "evidence" });

  const rejections: NonNullable<MeetingIntelligenceDiagnosticEvent["rejections"]> = {
    decisionEvidenceNotInInput: 0,
    decisionNotConfirmed: 0,
    actionEvidenceNotInInput: 0,
    actionTaskNotSupported: 0,
  };
  let decisionTextReplacedWithEvidence = 0;
  const decisions = output.decisions.flatMap((decision) => {
    if (!hasInputEvidence(notes, decision.evidence)) {
      rejections.decisionEvidenceNotInInput! += 1;
      return [];
    }
    if (!hasConfirmedDecision(decision.evidence)) {
      rejections.decisionNotConfirmed! += 1;
      return [];
    }
    const textIsFromEvidence = fieldExistsInEvidence(decision.text, decision.evidence);
    if (!textIsFromEvidence) decisionTextReplacedWithEvidence += 1;
    return [{
      ...decision,
      text: textIsFromEvidence ? decision.text.trim() : decision.evidence.trim(),
      evidence: decision.evidence.trim(),
    }];
  });
  const actionItems = output.actionItems.flatMap((item) => {
    if (!hasInputEvidence(notes, item.evidence)) {
      rejections.actionEvidenceNotInInput! += 1;
      return [];
    }
    if (!taskMatchesEvidence(item.task, item.evidence)) {
      rejections.actionTaskNotSupported! += 1;
      return [];
    }
    const owner = item.owner.trim();
    const deadline = item.deadline.trim();
    const statusNotes = item.statusNotes.trim();
    return [{
      ...item,
      task: item.task.trim(),
      owner: !owner || normalizeText(owner) === normalizeText(MISSING) || !fieldExistsInEvidence(owner, item.evidence) ? MISSING : owner,
      deadline: !deadline || normalizeText(deadline) === normalizeText(MISSING) || !fieldExistsInEvidence(deadline, item.evidence) ? MISSING : deadline,
      statusNotes: !statusNotes || normalizeText(statusNotes) === normalizeText(MISSING) || !fieldExistsInEvidence(statusNotes, item.evidence) ? MISSING : statusNotes,
      evidence: item.evidence.trim(),
    }];
  });
  const openQuestions = output.openQuestions.filter((item) => hasInputEvidence(notes, item.evidence));
  const risksAndBlockers = output.risksAndBlockers.flatMap((item) => {
    if (!hasInputEvidence(notes, item.evidence)) return [];
    return [{
      ...item,
      type: item.type === "blocker" && !EXPLICIT_BLOCKER_LANGUAGE.test(item.evidence) ? "risk" as const : item.type,
    }];
  });

  emitDiagnostic(diagnostic, {
    stage: "filtering",
    outcome: "passed",
    category: "evidence",
    counts: { decisions: decisions.length, actionItems: actionItems.length },
    rejections,
    adjustments: { decisionTextReplacedWithEvidence },
  });

  return {
    status: "ready",
    clarificationMessage: "",
    executiveSummary: output.executiveSummary.trim(),
    summaryEvidence,
    decisions,
    actionItems,
    openQuestions,
    risksAndBlockers,
    recommendedNextSteps: output.recommendedNextSteps.map((step) => step.trim()).filter(Boolean),
  };
}

export async function executeMeetingIntelligence(
  notes: string,
  generate: () => Promise<unknown>,
  diagnostic?: MeetingIntelligenceDiagnostic,
): Promise<{ success: true; report: MeetingIntelligenceReport } | { success: false; error: string }> {
  const currentStage: { value: MeetingIntelligenceDiagnosticEvent["stage"] } = { value: "generateText" };
  try {
    emitDiagnostic(diagnostic, { stage: "generateText", outcome: "started" });
    const output = await generate();
    emitDiagnostic(diagnostic, { stage: "generateText", outcome: "passed", category: "model" });
    currentStage.value = "output_object";
    if (output === undefined || output === null) {
      emitDiagnostic(diagnostic, { stage: currentStage.value, outcome: "failed", category: "structured_output", code: "OUTPUT_NOT_RECEIVED" });
      return { success: false, error: "Nie udało się przeanalizować notatek. Spróbuj ponownie." };
    }
    emitDiagnostic(diagnostic, {
      stage: currentStage.value,
      outcome: "passed",
      category: "structured_output",
      counts: outputCounts(output),
    });
    currentStage.value = "zod_validation";
    const report = validateMeetingIntelligenceOutput(output, notes, (event) => {
      currentStage.value = event.stage;
      emitDiagnostic(diagnostic, event);
    });
    if (!report) return { success: false, error: "Wynik analizy nie przeszedł walidacji. Spróbuj ponownie." };
    emitDiagnostic(diagnostic, {
      stage: "final_report",
      outcome: "passed",
      counts: { decisions: report.decisions.length, actionItems: report.actionItems.length },
    });
    return { success: true, report };
  } catch (error) {
    const stage = currentStage.value;
    const category = stage === "generateText" ? "model" : stage === "output_object" ? "structured_output" : stage === "quote_verification" ? "evidence" : "validation";
    emitDiagnostic(diagnostic, {
      stage,
      outcome: "failed",
      category,
      status: safeHttpStatus(error),
      code: stage === "generateText" ? "GENERATION_FAILED" : "UNEXPECTED_ERROR",
    });
    return { success: false, error: "Nie udało się przeanalizować notatek. Spróbuj ponownie." };
  }
}

export function formatMeetingIntelligenceReport(report: MeetingIntelligenceReport) {
  if (report.status === "needs_clarification") return `Uzupełnij notatki\n\n${report.clarificationMessage}`;
  const bullets = (items: string[]) => items.length ? items.map((item) => `- ${item}`).join("\n") : "Brak danych";
  const decisions = report.decisions.length
    ? report.decisions.map((item) => `- ${item.text}\n  Fragment: „${item.evidence}”`).join("\n")
    : "Nie ustalono";
  const actions = report.actionItems.length
    ? report.actionItems.map((item) => `| ${item.task} | ${item.owner} | ${item.deadline} | ${item.statusNotes} |\n  Fragment: „${item.evidence}”`).join("\n")
    : "Brak danych";
  const questions = report.openQuestions.length
    ? report.openQuestions.map((item) => `- ${item.text}\n  Fragment: „${item.evidence}”`).join("\n")
    : "Brak danych";
  const risks = report.risksAndBlockers.length
    ? report.risksAndBlockers.map((item) => `- ${item.type === "blocker" ? "Faktyczna blokada" : "Potencjalne ryzyko"}: ${item.description}\n  Fragment: „${item.evidence}”`).join("\n")
    : "Brak danych";
  return [
    "EXECUTIVE SUMMARY", report.executiveSummary || "Brak danych",
    "DECISIONS MADE", decisions,
    "ACTION ITEMS", "| Task | Owner | Deadline | Status / Notes |", "| --- | --- | --- | --- |", actions,
    "OPEN QUESTIONS", questions,
    "RISKS & BLOCKERS", risks,
    "RECOMMENDED NEXT STEPS (rekomendacje agenta, nie zobowiązania)", bullets(report.recommendedNextSteps),
  ].join("\n\n");
}
