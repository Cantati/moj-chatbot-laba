import { redirect } from "next/navigation";
import { getKnowledgeBaseSupabaseClient } from "../../lib/supabase-admin";
import { getVerifiedSupabaseUser } from "../../lib/supabase-auth";
import { loadBriefingsHistory, type BriefingHistoryRecord } from "../../lib/morning-briefing";

export const dynamic = "force-dynamic";

function displayDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data niedostępna";
  return new Intl.DateTimeFormat("pl-PL", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Warsaw",
  }).format(date);
}

function getSources(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((source) => {
    if (!source || typeof source !== "object") return [];
    const item = source as Record<string, unknown>;
    if (typeof item.url !== "string") return [];
    try {
      const url = new URL(item.url);
      if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return [];
      return [{
        url: url.href,
        title: typeof item.title === "string" && item.title.trim() ? item.title : url.hostname,
        source: typeof item.source === "string" ? item.source : "",
        publishedAt: typeof item.publishedAt === "string" ? item.publishedAt : "",
      }];
    } catch {
      return [];
    }
  });
}

function BriefingCard({ briefing }: { briefing: BriefingHistoryRecord }) {
  const sources = getSources(briefing.sources);
  return (
    <article className="briefing-card">
      <header className="briefing-card-header">
        <h2>{displayDate(briefing.created_at)}</h2>
        <span>Wyzwalacz: {briefing.trigger_type}</span>
        <span>Status: {briefing.status}</span>
      </header>
      <details>
        <summary>Rozwiń pełną treść briefingu</summary>
        <div className="briefing-content">{briefing.content}</div>
      </details>
      <section className="briefing-sources" aria-label="Źródła briefingu">
        <h3>Źródła</h3>
        {sources.length ? (
          <ul>{sources.map((source, index) => (
            <li key={`${source.url}-${index}`}>
              <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>
              {source.source && <span> — {source.source}</span>}
              {source.publishedAt && <span> ({displayDate(source.publishedAt)})</span>}
            </li>
          ))}</ul>
        ) : <p>Brak dostępnych źródeł.</p>}
      </section>
    </article>
  );
}

export default async function BriefingsPage() {
  const result = await loadBriefingsHistory({
    getUser: () => getVerifiedSupabaseUser(),
    read: async () => {
      const { data, error } = await getKnowledgeBaseSupabaseClient()
        .from("briefings")
        .select("id, created_at, content, status, trigger_type, sources")
        .order("created_at", { ascending: false })
        .limit(20);
      return { data, error };
    },
  });

  if (result.kind === "unauthorized") redirect("/login?next=%2Fbriefings");

  return (
    <main className="briefings-page">
      <header className="mission-header">
        <div><a href="/">← Mój chatbot</a><h1>Briefingi</h1></div>
      </header>
      {result.kind === "error" ? (
        <p className="error" role="alert">Nie udało się pobrać historii briefingów. Spróbuj ponownie później.</p>
      ) : result.records.length === 0 ? (
        <p className="status">Nie ma jeszcze zapisanych briefingów.</p>
      ) : (
        <section className="briefings-list" aria-label="Historia briefingów">
          {result.records.map((briefing) => <BriefingCard key={String(briefing.id)} briefing={briefing} />)}
        </section>
      )}
    </main>
  );
}
