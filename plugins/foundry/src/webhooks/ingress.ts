import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { webhookId } from "../core/model";
import { permits, type Delivery } from "../core/webhooks";
import type { Ledger, WebhookStore } from "../ports";
import { installationBudget, maxBodyBytes, webhookBudget, webhookIdHeader } from "./limits";
import { adapterFor, type ExternalOccurrence } from "./providers";

const jsonType = /^application\/json(?:[ \t]*;[ \t]*charset=(?:utf-8|"utf-8"))?$/i;
function empty(status: number) {
  return new Response(null, { status });
}

// Content-Length is optional and untrusted. Bound the stream even for chunked transfers.
async function readBody(request: Request): Promise<Uint8Array | 400 | 408 | 413> {
  const length = request.headers.get("content-length");
  if (length !== null && !/^[0-9]+$/.test(length)) return 400;
  const limit = length === null ? maxBodyBytes : Number(length);
  if (limit > maxBodyBytes) return 413;
  if (!request.body || !limit) return 400;

  const reader = request.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    cancel();
  }, 1000);
  try {
    let bytes = new Uint8Array(0);
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (expired) return 408;
      if (done) break;
      const nextSize = size + value.byteLength;
      if (nextSize > limit) {
        cancel();
        return 413;
      }
      // Grow with received bytes, without retaining an array of tiny chunks.
      if (nextSize > bytes.length) {
        const grown = new Uint8Array(Math.min(limit, Math.max(nextSize, bytes.length * 2)));
        grown.set(bytes);
        bytes = grown;
      }
      bytes.set(value, size);
      size = nextSize;
    }
    if (length !== null && size !== limit) return 400;
    return bytes.subarray(0, size);
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

/** Bound both work in progress and starts per minute. Only known IDs get buckets. */
function budget(rate: number, concurrency: number) {
  let until = 0,
    remaining = 0,
    active = 0;
  return () => {
    const now = Date.now();
    if (now >= until) {
      until = now + 60_000;
      remaining = rate;
    }
    if (active >= concurrency || !remaining) return;
    remaining--;
    active++;
    return () => {
      active--;
    };
  };
}

export function registerWebhooks(
  bb: BbPluginApi,
  store: WebhookStore,
  ledger: Pick<Ledger, "atomic" | "ingest">,
  changed?: () => void,
) {
  const global = budget(installationBudget.perMinute, installationBudget.concurrent);
  const perHook = new Map<string, ReturnType<typeof budget>>();
  bb.http.route(
    "POST",
    "/webhook",
    async ({ req }) => {
      const request = req.raw;
      const { headers } = request;
      const release = global();
      if (!release) return empty(429);
      let done: (() => void) | undefined;
      try {
        if (request.url.includes("?")) return empty(400);
        const parsed = webhookId.safeParse(headers.get(webhookIdHeader));
        if (!parsed.success) return empty(404);
        const id = parsed.data;
        const hook = store.find(id);
        if (!hook?.enabled) return empty(404);
        const refuse = (status: number) => {
          store.refuse(id);
          return empty(status);
        };
        if (!perHook.has(id)) {
          if (perHook.size >= 100) for (const key of perHook.keys()) if (!store.find(key)) perHook.delete(key);
          perHook.set(id, budget(webhookBudget.perMinute, webhookBudget.concurrent));
        }
        done = perHook.get(id)?.();
        if (!done) return refuse(429);
        const adapter = adapterFor(hook.settings);
        if (!jsonType.test(headers.get("content-type") ?? "") || headers.has("content-encoding")) return refuse(415);
        if (!adapter.accepts(headers)) return refuse(401);
        let bytes;
        try {
          bytes = await readBody(request);
        } catch {
          return refuse(400);
        }
        if (typeof bytes === "number") return refuse(bytes);
        // The webhook changed while the body arrived. This request was checked against settings that no
        // longer apply, so it is not counted against the new ones. Do not take a SQLite write lock either.
        if (store.find(id)?.generation !== hook.generation) return empty(401);
        const key = store.secret(hook);
        if (!key) return refuse(503);
        const body = bytes;
        const verifies = (candidate: string) => adapter.verify(candidate, headers, body);
        const current = verifies(key);
        if (!current) {
          const previous = store.previousKey(id);
          if (!previous || !verifies(previous)) return refuse(401);
        }
        const authentication = current ? {} : { previousKey: true as const };
        const result = ledger.atomic(() => {
          if (store.find(id)?.generation !== hook.generation) return 401;
          const at = new Date().toISOString();
          let event: ExternalOccurrence | undefined;
          try {
            const payload: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
            // Only a dedicated, authenticated test envelope can bypass event projection.
            if (
              payload &&
              typeof payload === "object" &&
              Object.keys(payload).length === 1 &&
              "bbWebhookTest" in payload &&
              payload.bbWebhookTest === true
            ) {
              store.record(id, { at, outcome: "test", type: null, matches: 0, ...authentication });
              return 204;
            }
            event = adapter.project(headers, payload, at);
          } catch {
            store.record(id, { at, outcome: "error", failure: "payload", matches: 0, type: null, ...authentication });
            return 400;
          }
          const record: Delivery = {
            ...authentication,
            at,
            type: null,
            matches: 0,
            outcome: adapter.isPing?.(headers) ? "ping" : "ignored",
          };
          let status = 204;
          if (event) {
            record.type = event.type;
            const occurrence = event;
            const projects = hook.settings.scopes
              .filter((s) => permits(s, s.projectId, occurrence.type, occurrence.data))
              .map((s) => s.projectId);
            if (!projects.length) record.outcome = "rejected";
            else
              try {
                const capture = ledger.ingest(event, { webhookId: id, projects });
                record.matches = capture.matches;
                record.outcome = capture.duplicate ? "duplicate" : "accepted";
              } catch {
                record.outcome = "error";
                record.failure = "capture";
                status = 500;
              }
          }
          store.record(id, record);
          return status;
        });
        if (result !== 401) changed?.();
        return empty(result);
      } catch {
        return empty(500);
      } finally {
        done?.();
        release();
      }
    },
    { auth: "none" },
  );
}
