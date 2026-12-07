"use client";

import { useState, type FormEvent } from "react";

type TriageResult = {
  sender: string;
  subject: string;
  category: "oferta i ceny" | "problem techniczny" | "płatności" | "reklamacja" | "inne";
  priority: "wysoki" | "średni" | "niski";
  priorityReason: string;
  replyDraft: string;
};
type TriageItem = { ok: true; result: TriageResult } | { ok: false; error: string };

export default function EmailTriagePage() {
  const [text, setText] = useState("");
  const [results, setResults] = useState<TriageItem[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setResults([]);
    setCopiedIndex(null);
    setPending(true);
    try {
      const response = await fetch("/api/email-triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await response.json() as { error?: string; results?: TriageItem[] };
      if (!response.ok) throw new Error(data.error ?? "Nie udało się uruchomić triage.");
      setResults(data.results ?? []);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Nie udało się uruchomić triage.");
    } finally {
      setPending(false);
    }
  }

  async function copyDraft(draft: string, index: number) {
    try {
      await navigator.clipboard.writeText(draft);
      setCopiedIndex(index);
    } catch {
      setError("Nie udało się skopiować szkicu. Zaznacz i skopiuj go ręcznie.");
    }
  }

  return (
    <main className="mission-page">
      <header className="mission-header">
        <div><a href="/">← Mój chatbot</a><h1>Email Triage</h1></div>
      </header>
      <p>Wklej maksymalnie 10 wiadomości. Oddziel każdą następną osobną linią zawierającą wyłącznie ---.</p>
      <form className="triage-form" onSubmit={handleSubmit}>
        <label htmlFor="email-batch">Wiadomości e-mail</label>
        <textarea
          id="email-batch"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={'Od: klient@example.com\nTemat: Pytanie o ofertę\n\nTreść wiadomości…\n---\nOd: …'}
          rows={14}
          maxLength={120000}
          required
          disabled={pending}
        />
        <button className="new-conversation-button" type="submit" disabled={pending || !text.trim()}>
          {pending ? "Agent sortuje…" : "Uruchom triage"}
        </button>
      </form>
      {pending && <p className="status" role="status">Agent sortuje…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {results.length > 0 && <section className="triage-results" aria-label="Wyniki triage">
        {results.map((item, index) => item.ok ? (
          <article className="triage-card" key={index}>
            <h2>Wiadomość {index + 1}</h2>
            <dl>
              <dt>Nadawca</dt><dd>{item.result.sender}</dd>
              <dt>Temat</dt><dd>{item.result.subject}</dd>
              <dt>Kategoria</dt><dd>{item.result.category}</dd>
              <dt>Priorytet</dt><dd>{item.result.priority}</dd>
              <dt>Uzasadnienie priorytetu</dt><dd>{item.result.priorityReason}</dd>
              <dt>Szkic odpowiedzi</dt><dd className="triage-draft">{item.result.replyDraft}</dd>
            </dl>
            <button type="button" className="triage-copy-button" onClick={() => void copyDraft(item.result.replyDraft, index)}>
              {copiedIndex === index ? "Skopiowano" : "Kopiuj szkic"}
            </button>
          </article>
        ) : (
          <article className="triage-card" key={index}>
            <h2>Wiadomość {index + 1}</h2><p className="error" role="alert">{item.error}</p>
          </article>
        ))}
      </section>}
    </main>
  );
}
