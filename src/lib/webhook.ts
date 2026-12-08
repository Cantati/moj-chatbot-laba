import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const webhookRequestSchema = z.strictObject({
  event_id: z.string().trim().min(1).max(256),
  type: z.string().trim().min(1).max(100),
  data: z.record(z.string(), z.unknown()),
});

export const newReviewDataSchema = z.object({
  klient: z.string().trim().min(1).max(200),
  ocena: z.number().int().min(1).max(5),
  tresc: z.string().trim().min(1).max(8_000),
});

export const webhookNoteSchema = z.strictObject({
  eventDescription: z.string().trim().min(1).max(1_200),
  urgency: z.enum(["niska", "umiarkowana", "wysoka"]),
  recommendedReaction: z.string().trim().min(1).max(1_500),
});

export type WebhookEvent = z.infer<typeof webhookRequestSchema>;
export type WebhookNote = z.infer<typeof webhookNoteSchema>;

const MAX_BODY_BYTES = 16_384;

function hasValidSecret(request: Request, secret: string) {
  const authorization = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const digest = (value: string) => createHmac("sha256", "laba-webhook-auth").update(value).digest();
  return timingSafeEqual(digest(authorization), digest(expected));
}

function jsonResponse(body: unknown, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0" } });
}

async function readBoundedBody(request: Request): Promise<{ body: string } | { tooLarge: true }> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return { tooLarge: true };

  const reader = request.body?.getReader();
  if (!reader) return { body: "" };
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { body: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { body: "\u0000" };
  }
}

export function formatWebhookNote(note: WebhookNote) {
  return [
    "Opis zdarzenia:", note.eventDescription,
    "Ocena pilności:", note.urgency,
    "Rekomendowana reakcja:", note.recommendedReaction,
  ].join("\n\n");
}

export function createWebhookHandler(dependencies: {
  secret?: string;
  isConfigured?: () => boolean;
  reserve: (event: WebhookEvent) => Promise<"reserved" | "duplicate">;
  generate: (event: WebhookEvent) => Promise<unknown>;
  complete: (event: WebhookEvent, content: string) => Promise<boolean>;
  fail: (event: WebhookEvent) => Promise<void>;
}) {
  return async (request: Request) => {
    if (!dependencies.secret?.trim()) return jsonResponse({ error: "Webhook nie jest skonfigurowany." }, 503);
    if (!hasValidSecret(request, dependencies.secret)) return jsonResponse({ error: "Brak autoryzacji." }, 401);

    let read: { body: string } | { tooLarge: true };
    try {
      read = await readBoundedBody(request);
    } catch {
      return jsonResponse({ error: "Nie udało się odczytać żądania." }, 400);
    }
    if ("tooLarge" in read) {
      return jsonResponse({ error: "Dane zdarzenia są za duże." }, 413);
    }

    let input: unknown;
    try {
      input = JSON.parse(read.body);
    } catch {
      return jsonResponse({ error: "Nieprawidłowy format JSON." }, 400);
    }
    const parsed = webhookRequestSchema.safeParse(input);
    if (!parsed.success || parsed.data.type !== "nowa_opinia") {
      return jsonResponse({ error: "Nieprawidłowe dane zdarzenia." }, 400);
    }
    const event = parsed.data;
    if (!newReviewDataSchema.safeParse(event.data).success) {
      return jsonResponse({ error: "Dane opinii są nieprawidłowe." }, 400);
    }
    if (dependencies.isConfigured && !dependencies.isConfigured()) {
      return jsonResponse({ error: "Brak konfiguracji modelu webhooka." }, 503);
    }

    let reservation: "reserved" | "duplicate";
    try {
      reservation = await dependencies.reserve(event);
    } catch {
      return jsonResponse({ error: "Nie udało się zarezerwować zdarzenia." }, 500);
    }
    if (reservation === "duplicate") {
      return jsonResponse({ ok: true, duplicate: true, message: "Zdarzenie już przetworzono lub jest w trakcie obsługi." }, 200);
    }

    try {
      const generated = webhookNoteSchema.safeParse(await dependencies.generate(event));
      if (!generated.success) {
        await dependencies.fail(event);
        return jsonResponse({ error: "Nie udało się przygotować notatki dla tego zdarzenia." }, 502);
      }
      const content = formatWebhookNote(generated.data);
      if (!await dependencies.complete(event, content)) {
        await dependencies.fail(event);
        return jsonResponse({ error: "Nie udało się zapisać reakcji webhooka." }, 500);
      }
      return jsonResponse({ ok: true, duplicate: false, status: "ok" }, 200);
    } catch {
      try {
        await dependencies.fail(event);
      } catch {
        // Nie ujawniamy szczegółów wewnętrznego błędu ani danych zdarzenia.
      }
      return jsonResponse({ error: "Nie udało się obsłużyć zdarzenia." }, 502);
    }
  };
}
