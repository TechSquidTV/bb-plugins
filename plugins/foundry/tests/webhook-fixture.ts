import { createHmac } from "node:crypto";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { onTestFinished, vi } from "vite-plus/test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { createLedger } from "../src/ledger";
import { createWebhookStore } from "../src/webhooks/store";
import { registerWebhooks } from "../src/webhooks/ingress";
import type { Occurrence } from "../src/core/sources";
import { providerFor } from "../src/core/sources";
import { managementContract } from "../src/management-contract";
import type { Hook, ProviderHealth, Scope } from "../src/core/webhooks";
import { projectId } from "./fixtures";
import type { startHost } from "./host";

/** Hex HMAC-SHA256 of a body, as raw-body HMAC custom webhooks expect after `sha256=`. */
export function signHmac(secret: string, body: string | Uint8Array) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/** The `X-Hub-Signature-256` value GitHub sends. */
export function signGithub(secret: string, body: string | Uint8Array) {
  return "sha256=" + signHmac(secret, body);
}

/** The `Sentry-Hook-Signature` value Sentry sends. */
export function signSentry(secret: string, body: string | Uint8Array) {
  return signHmac(secret, body);
}

export function receiverFixture(
  bb: BbPluginApi,
  scopes: Scope[],
  secret: string,
  capture: (event: Occurrence) => void,
) {
  const ledger = createLedger(bb.storage.database());
  const store = createWebhookStore(
    bb,
    ledger,
    () => {},
    () => {},
  );
  const scope = scopes[0];
  if (!scope) throw new Error("Missing scope");
  const settings = { label: "test", provider: providerFor(scope.type), scopes };
  let target = store.enable({ ...store.save({ settings, secret }), enabled: true });
  registerWebhooks(bb, store, {
    atomic: ledger.atomic,
    ingest: (event) => {
      capture(event);
      return { matches: 0, duplicate: false };
    },
  });
  return {
    id: target.id,
    store,
    rotate: (secret: string) => {
      target = store.save({ settings, target, secret });
    },
  };
}

export async function connect(host: ReturnType<typeof startHost>, scope: Scope, secret: string) {
  const call = (method: string, input: object) => host.harness.behavior.callRpc(method, input);
  const target = managementContract["webhooks.save"].output.parse(
    await call("webhooks.save", {
      settings: { provider: providerFor(scope.type), label: "Test", scopes: [scope] },
      secret,
    }),
  );
  await call("webhooks.enable", { ...target, enabled: true });
  return target.id;
}
export function githubScope(repositoryId: string): Scope {
  return { type: "github.issue", projectId, config: { repositoryId } };
}

/** A webhook directory entry with no bindings, deliveries or refusals. */
export function hook(settings: Hook["settings"], overrides: Partial<Hook> = {}): Hook {
  const id = overrides.id ?? "00000000-0000-4000-8000-000000000009";
  return {
    id,
    path: "/hooks/" + id,
    generation: 1,
    enabled: true,
    refused: 0,
    triggers: [],
    recent: [],
    health: { configured: false, lastVerifiedAt: null, lastErrorAt: null },
    settings,
    ...overrides,
  };
}

/** One enabled GitHub webhook and one enabled Sentry webhook in the demo project, with the given health. */
export function hookFixtures({ github, sentry }: { github: ProviderHealth; sentry: ProviderHealth }): Hook[] {
  const scopes: Scope[] = [
    { type: "github.issue", projectId, config: { repositoryId: "42" } },
    {
      type: "sentry.issue",
      projectId,
      config: { installationId: "b2ad44c3-f121-4e32-aad0-9691d1526b4f", sentryProjectId: "42" },
    },
  ];
  return scopes.map((scope, i) => {
    const provider = providerFor(scope.type);
    return hook(
      { label: provider, provider, scopes: [scope] },
      { id: "00000000-0000-4000-8000-00000000000" + i, health: i ? sentry : github },
    );
  });
}

/**
 * A disposable host with one enabled webhook for `scopes`. `post` sends `raw` to the receiver with
 * the webhook ID header set, signed by `sign` unless other headers are given.
 */
export function webhookReceiver(
  scopes: Scope[],
  secret: string,
  raw: Buffer<ArrayBuffer>,
  sign: (bytes: Buffer<ArrayBuffer>) => HeadersInit,
) {
  const { bb, harness } = createFakePluginHost({ pluginId: "foundry" });
  onTestFinished(() => harness.lifecycle.dispose());
  const capture = vi.fn<(occurrence: Occurrence) => void>();
  const fixture = receiverFixture(bb, scopes, secret, capture);
  function post(body = raw, headers: HeadersInit = sign(body), path = "/webhook") {
    const copy = new Headers(headers);
    copy.set("x-foundry-webhook", fixture.id);
    return harness.behavior.fetchHttp("POST", path, { body, headers: copy });
  }
  return { harness, post, capture, ...fixture };
}
