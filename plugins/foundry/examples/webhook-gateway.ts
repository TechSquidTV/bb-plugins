import { createServer, request, type RequestListener } from "node:http";
import { pathToFileURL } from "node:url";
import {
  bearerHeader,
  installationBudget,
  maxBodyBytes,
  providerHeaders,
  webhookIdHeader,
} from "../src/webhooks/limits.ts";

const host = "127.0.0.1";
const allowed = new Set<string>(providerHeaders);
const maximum = maxBodyBytes;

/** Run on a dedicated loopback port behind Funnel. Never forward an arbitrary request target. */
export function gateway(upstream: number): RequestListener {
  let active = 0,
    starts = 0,
    reset = 0;
  return (incoming, outgoing) => {
    const reject = (status: number) => {
      if (!outgoing.headersSent && !outgoing.destroyed) outgoing.writeHead(status, { connection: "close" }).end();
    };
    const id = /^\/hooks\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(
      incoming.url ?? "",
    )?.[1];
    if (incoming.method !== "POST" || !id) return reject(404);
    const now = Date.now();
    if (now >= reset) {
      reset = now + 60_000;
      starts = 0;
    }
    if (active >= installationBudget.concurrent || ++starts > installationBudget.perMinute) return reject(429);
    if (Number(incoming.headers["content-length"]) > maximum) return reject(413);
    active++;
    const timeout = setTimeout(() => reject(408), 5000);
    outgoing.once("close", () => {
      active--;
      clearTimeout(timeout);
    });
    const bytes = Buffer.allocUnsafe(maximum);
    let size = 0;
    incoming.on("error", () => reject(400));
    incoming.on("data", (chunk: Buffer) => {
      if (outgoing.headersSent) return;
      if (size + chunk.length > maximum) return reject(413);
      size += chunk.copy(bytes, size);
    });
    incoming.on("end", () => {
      if (outgoing.headersSent || outgoing.destroyed) return;
      const headers = Object.fromEntries(Object.entries(incoming.headers).filter(([key]) => allowed.has(key)));
      // BB must never interpret a sender credential as a BB session.
      const bearer = incoming.headers.authorization?.match(/^Bearer ([a-zA-Z0-9._~+/-]+=*)$/i)?.[1];
      if (bearer) headers[bearerHeader] = bearer;
      const forward = request(
        {
          host,
          port: upstream,
          method: "POST",
          path: "/api/v1/plugins/foundry/http/webhook",
          headers: { ...headers, [webhookIdHeader]: id, "content-length": size },
        },
        (result) => {
          result.resume();
          reject(result.statusCode ?? 502);
        },
      );
      outgoing.once("close", () => forward.destroy());
      forward.on("error", () => reject(502));
      forward.end(bytes.subarray(0, size));
    });
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 8787)
    throw new Error("Provide the BB loopback port");
  const server = createServer({ headersTimeout: 5000, requestTimeout: 6000 }, gateway(port));
  server.maxConnections = 64;
  server.listen(8787, host);
}
