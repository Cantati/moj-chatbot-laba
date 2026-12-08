const secret = process.env.CRON_SECRET?.trim();
if (!secret) {
  console.error("Brak CRON_SECRET. Uzupełnij .env.local i uruchom ponownie.");
  process.exitCode = 1;
} else {
  const baseUrl = process.env.BRIEFING_TEST_URL?.trim() || "http://localhost:3000";
  try {
    const response = await fetch(new URL("/api/cron/morning", baseUrl), {
      headers: { Authorization: `Bearer ${secret}` },
      cache: "no-store",
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      console.error(`Briefing nie powstał (HTTP ${response.status}).`, body?.error ?? "Sprawdź konfigurację i logi serwera.");
      process.exitCode = 1;
    } else {
      console.log("Briefing zapisany.");
      if (body?.briefing?.content) console.log(body.briefing.content);
    }
  } catch {
    console.error("Nie udało się połączyć z lokalnym serwerem.");
    process.exitCode = 1;
  }
}
