import type { MeetingIntelligenceReport } from "./meeting-intelligence";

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
