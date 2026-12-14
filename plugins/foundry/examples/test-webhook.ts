import { createHmac, randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";

export const testBody = '{"bbWebhookTest":true}';
export function testHeaders(mode: string, secret: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (mode === "standard") {
    if (!secret.startsWith("whsec_")) throw new Error("Invalid signing key");
    const timestamp = String(Math.floor(Date.now() / 1000));
    const id = randomUUID();
    headers["webhook-id"] = id;
    headers["webhook-timestamp"] = timestamp;
    // Standard Webhooks: HMAC-SHA256 of "id.timestamp.body" keyed by the base64 secret after "whsec_".
    const key = Buffer.from(secret.slice("whsec_".length), "base64");
    const signed = `${id}.${timestamp}.${testBody}`;
    headers["webhook-signature"] = "v1," + createHmac("sha256", key).update(signed).digest("base64");
  } else if (mode === "bearer") headers["authorization"] = "Bearer " + secret;
  else {
    const digest = createHmac("sha256", secret).update(testBody).digest("hex");
    if (mode === "github") {
      headers["x-github-event"] = "ping";
      headers["x-hub-signature-256"] = "sha256=" + digest;
    } else if (mode === "sentry") {
      headers["sentry-hook-resource"] = "issue";
      headers["sentry-hook-signature"] = digest;
    } else if (mode === "hmac") headers["x-webhook-signature-256"] = "sha256=" + digest;
    else throw new Error("Unknown mode");
  }
  return headers;
}
async function main() {
  const [, , mode, destination] = process.argv;
  if (!mode || !destination || !process.stdin.isTTY || process.argv.length !== 4) throw new Error("Invalid arguments");
  const url = new URL(destination);
  if (
    url.protocol !== "https:" ||
    destination !== url.origin + url.pathname ||
    !/^\/hooks\/[0-9a-f-]{36}$/.test(url.pathname)
  )
    throw new Error("Invalid destination");
  process.stdout.write(
    "Verify the gateway address before continuing.\n" + url.href + "\nCredential (hidden, Ctrl+C to cancel) ",
  );
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  let secret: string;
  try {
    secret = await terminal.question("");
  } finally {
    terminal.close();
    process.stdout.write("\n");
  }
  if (!/^[!-~]{16,1024}$/.test(secret)) throw new Error("Invalid credential");
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: testHeaders(mode, secret),
    body: testBody,
  });
  await response.body?.cancel();
  process.stdout.write("HTTP " + response.status + ". Confirm a new test in Recent deliveries.\n");
  if (response.status !== 204) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch(() => {
    process.stderr.write(
      "Test failed. Check mode, HTTPS endpoint, credential and gateway. Use an interactive terminal.\n",
    );
    process.exitCode = 1;
  });
}
