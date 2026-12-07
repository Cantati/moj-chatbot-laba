"use client";

import { useState, type FormEvent } from "react";
import { missionRegistry } from "../../lib/missions";
import { formatMeetingIntelligenceReport } from "../../lib/meeting-intelligence-format";
import type { MeetingIntelligenceReport } from "../../lib/meeting-intelligence";

type Report = {
  hasSources: boolean;
  summary: string | null;
  keyInformation: string[];
  conclusions: string[];
  sources: { title: string; url: string }[];
  message?: string;
};
type Comparison = {
  companies: string[];
  rows: { criterion: string; cells: { value: string; sources: { title: string; url: string }[] }[] }[];
  recommendation: string | null;
  justification: string;
  sources: { title: string; url: string }[];
};
type MeetingReport = MeetingIntelligenceReport;

export default function MissionsPage() {
  const [topic, setTopic] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [companies, setCompanies] = useState(["", "", ""]);
  const [criteriaText, setCriteriaText] = useState("");
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [comparisonError, setComparisonError] = useState("");
  const [comparisonPending, setComparisonPending] = useState(false);
  const [meetingNotes, setMeetingNotes] = useState("");
  const [meetingReport, setMeetingReport] = useState<MeetingReport | null>(null);
  const [meetingError, setMeetingError] = useState("");
  const [meetingPending, setMeetingPending] = useState(false);
  const [meetingCopied, setMeetingCopied] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setReport(null);
    setPending(true);
    try {
      const response = await fetch("/api/missions/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic }),
      });
      const data = await response.json() as { error?: string; report?: Report };
      if (!response.ok) throw new Error(data.error ?? "Nie udało się uruchomić misji.");
      if (!data.report) throw new Error("Nie otrzymano wyniku raportu.");
      setReport(data.report);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Nie udało się uruchomić misji.");
    } finally {
      setPending(false);
    }
  }

  async function handleComparisonSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setComparisonError("");
    setComparison(null);
    setComparisonPending(true);
    try {
      const response = await fetch("/api/missions/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companies, criteria: criteriaText.split(",").map((criterion) => criterion.trim()) }),
      });
      const data = await response.json() as { error?: string; comparison?: Comparison };
      if (!response.ok) throw new Error(data.error ?? "Nie udało się porównać firm.");
      if (!data.comparison) throw new Error("Nie otrzymano wyniku porównania.");
      setComparison(data.comparison);
    } catch (requestError) {
      setComparisonError(requestError instanceof Error ? requestError.message : "Nie udało się porównać firm.");
    } finally {
      setComparisonPending(false);
    }
  }

  async function handleMeetingSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMeetingError("");
    setMeetingReport(null);
    setMeetingCopied(false);
    setMeetingPending(true);
    try {
      const response = await fetch("/api/missions/meeting-intelligence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: meetingNotes }),
      });
      const data = await response.json() as { error?: string; report?: MeetingReport };
      if (!response.ok) throw new Error(data.error ?? "Nie udało się przeanalizować notatek.");
      if (!data.report) throw new Error("Nie otrzymano raportu ze spotkania.");
      setMeetingReport(data.report);
    } catch (requestError) {
      setMeetingError(requestError instanceof Error ? requestError.message : "Nie udało się przeanalizować notatek.");
    } finally {
      setMeetingPending(false);
    }
  }

  async function copyMeetingReport() {
    if (!meetingReport) return;
    try {
      await navigator.clipboard.writeText(formatMeetingIntelligenceReport(meetingReport));
      setMeetingCopied(true);
    } catch {
      setMeetingError("Nie udało się skopiować raportu. Zaznacz i skopiuj go ręcznie.");
    }
  }

  return (
    <main className="missions-page">
      <header className="missions-header">
        <div><a href="/">← Mój chatbot</a><h1>Misje</h1></div>
      </header>
      <section className="mission-registry" aria-label="Rejestr misji">
        {missionRegistry.map((mission) => (
          <article className="mission-tile" key={mission.id}>
            <h2>{mission.title}</h2>
            <p>{mission.description}</p>
            {mission.status === "planned" && <p>Wkrótce</p>}
          </article>
        ))}
      </section>
      <form className="report-form" onSubmit={handleSubmit}>
        <label htmlFor="report-topic">Temat</label>
        <input
          id="report-topic"
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
          maxLength={200}
          required
          disabled={pending}
        />
        <button type="submit" disabled={pending || !topic.trim()}>
          {pending ? "Agent pracuje…" : "Uruchom misję"}
        </button>
      </form>
      {pending && <p className="status" role="status">Agent pracuje…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {report && <section className="report-results" aria-label="Raport">
        <article className="report-section">
          <h2>Podsumowanie</h2>
          <p>{report.hasSources ? report.summary : report.message}</p>
        </article>
        <article className="report-section">
          <h2>Najważniejsze informacje</h2>
          {report.keyInformation.length > 0
            ? <ul>{report.keyInformation.map((item, index) => <li key={index}>{item}</li>)}</ul>
            : <p>Brak potwierdzonych informacji.</p>}
        </article>
        <article className="report-section">
          <h2>Wnioski</h2>
          {report.conclusions.length > 0
            ? <ul>{report.conclusions.map((item, index) => <li key={index}>{item}</li>)}</ul>
            : <p>Nie przygotowano wniosków bez źródeł.</p>}
        </article>
        <article className="report-section report-sources">
          <h2>Źródła</h2>
          {report.sources.length > 0
            ? <ul>{report.sources.map((source) => <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul>
            : <p>Brak źródeł.</p>}
        </article>
      </section>}
      <form className="comparison-form" onSubmit={handleComparisonSubmit}>
        <h2>{missionRegistry.find((mission) => mission.id === "porownanie-firm")?.title}</h2>
        {companies.map((company, index) => (
          <div key={index}>
            <label htmlFor={`comparison-company-${index}`}>Firma lub produkt {index + 1}</label>
            <input
              id={`comparison-company-${index}`}
              value={company}
              onChange={(event) => setCompanies((current) => current.map((name, itemIndex) => itemIndex === index ? event.target.value : name))}
              maxLength={120}
              required
              disabled={comparisonPending}
            />
          </div>
        ))}
        <label htmlFor="comparison-criteria">Kryteria (oddziel przecinkami)</label>
        <input
          id="comparison-criteria"
          value={criteriaText}
          onChange={(event) => setCriteriaText(event.target.value)}
          maxLength={650}
          placeholder="np. cena miesięczna w Polsce, liczba języków, wersja darmowa"
          required
          disabled={comparisonPending}
        />
        <button type="submit" disabled={comparisonPending || companies.some((company) => !company.trim()) || !criteriaText.trim()}>
          {comparisonPending ? "Agent pracuje…" : "Uruchom misję"}
        </button>
      </form>
      {comparisonPending && <p className="status" role="status">Agent pracuje…</p>}
      {comparisonError && <p className="error" role="alert">{comparisonError}</p>}
      {comparison && <section className="report-results" aria-label="Porównanie trzech firm">
        <div className="comparison-table-wrap">
          <table className="comparison-table">
            <thead><tr><th>Kryterium</th>{comparison.companies.map((company) => <th key={company}>{company}</th>)}</tr></thead>
            <tbody>{comparison.rows.map((row) => (
              <tr key={row.criterion}>
                <th scope="row">{row.criterion}</th>
                {row.cells.map((cell, index) => (
                  <td key={`${row.criterion}-${index}`}>
                    {cell.value}
                    {cell.sources.length > 0 && <ul className="comparison-cell-sources">
                      {cell.sources.map((source) => <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">Źródło: {source.title}</a></li>)}
                    </ul>}
                  </td>
                ))}
              </tr>
            ))}</tbody>
          </table>
        </div>
        <article className="comparison-recommendation">
          <h2>Rekomendacja</h2>
          <p>{comparison.recommendation ?? "Brak rekomendacji"}</p>
          <p>{comparison.justification}</p>
        </article>
        <article className="report-section report-sources">
          <h2>Źródła</h2>
          {comparison.sources.length > 0
            ? <ul>{comparison.sources.map((source) => <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul>
            : <p>Brak źródeł.</p>}
        </article>
      </section>}
      <details className="meeting-contract">
        <summary>Kontrakt misji: Meeting Intelligence</summary>
        <dl>
          <dt>Cel</dt><dd>Przekształcenie notatek lub transkryptu w raport biznesowy i plan działań.</dd>
          <dt>Wejście</dt><dd>Wklejone notatki lub transkrypt po polsku albo angielsku.</dd>
          <dt>Narzędzia</dt><dd>Istniejący model AI i wynik strukturyzowany walidowany przez Zod; bez wyszukiwania i integracji zewnętrznych.</dd>
          <dt>Wynik</dt><dd>Executive Summary, Decisions Made, Action Items, Open Questions, Risks &amp; Blockers oraz Recommended Next Steps.</dd>
          <dt>Kontrola</dt><dd>Decyzje, zadania, osoby i terminy są sprawdzane względem cytatów z wejściowych notatek.</dd>
        </dl>
      </details>
      <form className="meeting-form" onSubmit={handleMeetingSubmit}>
        <label htmlFor="meeting-notes">Meeting Notes / Transcript</label>
        <textarea
          id="meeting-notes"
          value={meetingNotes}
          onChange={(event) => setMeetingNotes(event.target.value)}
          maxLength={20000}
          required
          disabled={meetingPending}
          placeholder="Wklej notatki lub transkrypt spotkania po polsku albo angielsku…"
        />
        <button type="submit" disabled={meetingPending || !meetingNotes.trim()}>
          {meetingPending ? "Agent pracuje…" : "Uruchom misję"}
        </button>
      </form>
      {meetingPending && <p className="status" role="status">Agent pracuje…</p>}
      {meetingError && <p className="error" role="alert">{meetingError}</p>}
      {meetingReport && <section className="meeting-report" aria-label="Raport Meeting Intelligence">
        {meetingReport.status === "needs_clarification" ? (
          <article className="meeting-report-section"><h3>Uzupełnij notatki</h3><p>{meetingReport.clarificationMessage}</p></article>
        ) : (
          <>
            <article className="meeting-report-section"><h3>Executive Summary</h3><p>{meetingReport.executiveSummary || "Brak danych"}</p></article>
            <article className="meeting-report-section"><h3>Decisions Made</h3>
              {meetingReport.decisions.length ? <ul>{meetingReport.decisions.map((item, index) => <li key={index}>{item.text}<small className="meeting-evidence">Fragment: „{item.evidence}”</small></li>)}</ul> : <p>Nie ustalono</p>}
            </article>
            <article className="meeting-report-section"><h3>Action Items</h3>
              {meetingReport.actionItems.length ? <div className="meeting-action-table-wrap"><table className="meeting-action-table"><thead><tr><th>Task</th><th>Owner</th><th>Deadline</th><th>Status / Notes</th></tr></thead><tbody>
                {meetingReport.actionItems.map((item, index) => <tr key={index}><td>{item.task}<small className="meeting-evidence">Fragment: „{item.evidence}”</small></td><td>{item.owner}</td><td>{item.deadline}</td><td>{item.statusNotes}</td></tr>)}
              </tbody></table></div> : <p>Brak danych</p>}
            </article>
            <article className="meeting-report-section"><h3>Open Questions</h3>
              {meetingReport.openQuestions.length ? <ul>{meetingReport.openQuestions.map((item, index) => <li key={index}>{item.text}<small className="meeting-evidence">Fragment: „{item.evidence}”</small></li>)}</ul> : <p>Brak danych</p>}
            </article>
            <article className="meeting-report-section"><h3>Risks &amp; Blockers</h3>
              {meetingReport.risksAndBlockers.length ? <ul>{meetingReport.risksAndBlockers.map((item, index) => <li key={index}><strong>{item.type === "blocker" ? "Faktyczna blokada" : "Potencjalne ryzyko"}:</strong> {item.description}<small className="meeting-evidence">Fragment: „{item.evidence}”</small></li>)}</ul> : <p>Brak danych</p>}
            </article>
            <article className="meeting-report-section"><h3>Recommended Next Steps</h3>
              <p className="meeting-evidence">Rekomendacje agenta — nie decyzje ani zobowiązania uczestników.</p>
              {meetingReport.recommendedNextSteps.length ? <ul>{meetingReport.recommendedNextSteps.map((step, index) => <li key={index}>{step}</li>)}</ul> : <p>Brak danych</p>}
            </article>
            <button type="button" className="meeting-copy-button" onClick={() => void copyMeetingReport()}>
              {meetingCopied ? "Skopiowano raport" : "Kopiuj cały raport"}
            </button>
          </>
        )}
      </section>}
    </main>
  );
}
