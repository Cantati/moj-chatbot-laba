const secret = process.env.WEBHOOK_SECRET?.trim();
if (!secret) {
  console.error("Brak WEBHOOK_SECRET. Uzupełnij .env.local i uruchom ponownie.");
  process.exitCode = 1;
} else {
  const event = {
    event_id: "evt-101",
    type: "nowa_opinia",
    data: {
      klient: "Irena Sowa",
      ocena: 2,
      tresc: "Kurs był ciekawy, ale kubek pękł po tygodniu i nikt nie odpisał na moją reklamację.",
    },
  };
  try {
    const response = await fetch("http://localhost:3000/api/webhook", {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify(event),
      cache: "no-store",
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      console.error(`Webhook zakończył się HTTP ${response.status}.`, body?.error ?? "Sprawdź konfigurację serwera.");
      process.exitCode = 1;
    } else if (body?.duplicate) {
      console.log("Zdarzenie było już przyjęte; nie uruchomiono ponownie modelu.");
    } else {
      console.log("Zdarzenie przyjęte i zapisane.");
    }
  } catch {
    console.error("Nie udało się połączyć z lokalnym serwerem.");
    process.exitCode = 1;
  }
}
