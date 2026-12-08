const secret = process.env.CRON_SECRET?.trim();
const appUrlValue = process.env.APP_URL?.trim();

if (!secret || !appUrlValue) {
  console.error("Ustaw lokalnie CRON_SECRET i APP_URL w .env.local.");
  process.exitCode = 1;
} else {
  let endpoint;
  try {
    const appUrl = new URL(appUrlValue);
    if (appUrl.protocol !== "https:" || appUrl.username || appUrl.password) throw new Error("Invalid production URL");
    endpoint = new URL("/api/cron/morning", appUrl);
  } catch {
    console.error("APP_URL musi być poprawnym adresem HTTPS aplikacji produkcyjnej.");
    process.exitCode = 1;
  }

  if (endpoint) {
    try {
      const response = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${secret}`, "Cache-Control": "no-cache" },
        cache: "no-store",
      });
      const body = await response.json().catch(() => null);
      const result = body?.briefing;
      if (!response.ok) {
        console.error(`Briefing zakończył się HTTP ${response.status}.`, body?.error ?? "Sprawdź konfigurację aplikacji.");
        process.exitCode = 1;
      } else if (result?.duplicate) {
        console.log("Automatyczny briefing na dziś już istnieje; nie wygenerowano kolejnego.");
      } else {
        console.log("Żądanie produkcyjnego briefingu zakończone.");
      }
    } catch {
      console.error("Nie udało się połączyć z aplikacją produkcyjną.");
      process.exitCode = 1;
    }
  }
}
