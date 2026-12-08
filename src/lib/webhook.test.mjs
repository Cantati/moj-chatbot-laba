import test from "node:test";
import assert from "node:assert/strict";
import { createWebhookHandler } from "./webhook.ts";

const event = {
  event_id: "evt-101",
  type: "nowa_opinia",
  data: {
    klient: "Irena Sowa",
    ocena: 2,
    tresc: "Kurs był ciekawy, ale kubek pękł po tygodniu i nikt nie odpisał na moją reklamację.",
  },
};

function makeHandler(overrides = {}) {
  const state = { reservations: new Set(), notes: new Map(), reserveCalls: 0, generateCalls: 0, completeCalls: 0, failCalls: 0, sendCalls: 0 };
  const handler = createWebhookHandler({
    secret: "test-webhook-secret",
    reserve: async (input) => {
      state.reserveCalls += 1;
      if (state.reservations.has(input.event_id)) return "duplicate";
      state.reservations.add(input.event_id);
      state.notes.set(input.event_id, { status: "processing" });
      return "reserved";
    },
    generate: async () => {
      state.generateCalls += 1;
      return { eventDescription: "Klient zgłosił problem z kubkiem i brak odpowiedzi na reklamację.", urgency: "wysoka", recommendedReaction: "Sprawdzić reklamację i przygotować odpowiedź po weryfikacji." };
    },
    complete: async (input, content) => {
      state.completeCalls += 1;
      state.notes.set(input.event_id, { status: "ok", content });
      return true;
    },
    fail: async (input) => {
      state.failCalls += 1;
      state.notes.set(input.event_id, { status: "error" });
    },
    ...overrides,
  });
  const request = (body = event, authorization = "Bearer test-webhook-secret") => new Request("http://localhost/api/webhook", {
    method: "POST",
    headers: authorization ? { authorization, "content-type": "application/json" } : { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { handler, request, state };
}

test("brak i błędny sekret zwracają 401 przed bazą i modelem", async () => {
  const { handler, request, state } = makeHandler();
  assert.equal((await handler(request(event, ""))).status, 401);
  assert.equal((await handler(request(event, "Bearer wrong"))).status, 401);
  assert.equal(state.reserveCalls, 0);
  assert.equal(state.generateCalls, 0);
});

test("niepoprawny JSON i schemat zwracają 400 bez rezerwacji i modelu", async () => {
  const { handler, state } = makeHandler();
  const malformed = new Request("http://localhost/api/webhook", { method: "POST", headers: { authorization: "Bearer test-webhook-secret" }, body: "{" });
  const invalid = new Request("http://localhost/api/webhook", { method: "POST", headers: { authorization: "Bearer test-webhook-secret" }, body: JSON.stringify({ event_id: "", type: "nowa_opinia", data: [] }) });
  assert.equal((await handler(malformed)).status, 400);
  assert.equal((await handler(invalid)).status, 400);
  assert.equal(state.reserveCalls, 0);
  assert.equal(state.generateCalls, 0);
});

test("poprawny autoryzowany event zapisuje wewnętrzną notatkę, ale nie odsyła jej ani nie wysyła wiadomości", async () => {
  const { handler, request, state } = makeHandler();
  const response = await handler(request());
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "ok");
  assert.equal(state.notes.get("evt-101").status, "ok");
  assert.match(state.notes.get("evt-101").content, /Rekomendowana reakcja/);
  assert.equal("content" in body, false);
  assert.equal(state.sendCalls, 0);
});

test("duplikat event_id jest obsługiwany przed modelem", async () => {
  const { handler, request, state } = makeHandler();
  state.reservations.add(event.event_id);
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).duplicate, true);
  assert.equal(state.generateCalls, 0);
});

test("dwa równoczesne żądania tego samego event_id generują dokładnie jedną notatkę", async () => {
  const { handler, request, state } = makeHandler({
    generate: async () => {
      state.generateCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { eventDescription: "Zgłoszenie klienta.", urgency: "wysoka", recommendedReaction: "Zweryfikować zgłoszenie." };
    },
  });
  const [first, second] = await Promise.all([handler(request()), handler(request())]);
  assert.deepEqual([first.status, second.status].sort(), [200, 200]);
  const bodies = await Promise.all([first.json(), second.json()]);
  assert.equal(bodies.filter((body) => body.duplicate === true).length, 1);
  assert.equal(state.generateCalls, 1);
  assert.equal(state.completeCalls, 1);
});

test("błąd modelu ustawia status error i nie ujawnia błędu ani danych modelu", async () => {
  const { handler, request, state } = makeHandler({ generate: async () => { state.generateCalls += 1; throw new Error("private provider detail"); } });
  const response = await handler(request());
  const body = await response.json();
  assert.equal(response.status, 502);
  assert.equal(state.failCalls, 1);
  assert.equal(state.notes.get("evt-101").status, "error");
  assert.doesNotMatch(JSON.stringify(body), /private provider detail|Irena|kubek/);
});

test("zbyt duże żądanie zostaje odrzucone przed rezerwacją", async () => {
  const { handler, state } = makeHandler();
  const request = new Request("http://localhost/api/webhook", {
    method: "POST",
    headers: { authorization: "Bearer test-webhook-secret" },
    body: JSON.stringify({ ...event, data: { tresc: "x".repeat(17_000) } }),
  });
  assert.equal((await handler(request)).status, 413);
  assert.equal(state.reserveCalls, 0);
});
