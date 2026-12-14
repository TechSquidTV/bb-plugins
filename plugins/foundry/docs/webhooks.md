# Webhook gateway

[GitHub](github.md), [Sentry](sentry.md) and [custom webhooks](custom-webhooks.md) share one receiver in BB. Keep BB private and expose only a small dedicated gateway that forwards webhook requests to it.

Each webhook has its own URL, credential, allowed project/resource pairs and delivery history. Several triggers can share one webhook. Separate webhooks process the same provider event independently.

## Deploy the gateway

The example below uses [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel). Never point Funnel at BB, a general reverse proxy or BB's Tailscale Serve listener.

1. On the BB host, from `plugins/foundry`, run the [reference gateway](../examples/webhook-gateway.ts) with Node 22.19 or later and BB's local HTTP port (38886 here). Supervise it separately from BB.

   ```sh
   node examples/webhook-gateway.ts 38886
   ```

2. Check that port 8787 belongs to the gateway and that `/`, `/api/v1/projects` and other paths return 404. Check `tailscale serve status` and `tailscale funnel status` for existing mappings, then publish only the gateway on a free [Funnel HTTPS port](https://tailscale.com/docs/reference/tailscale-cli/funnel):

   ```sh
   tailscale funnel --https=8443 http://127.0.0.1:8787
   ```

3. Repeat the 404 checks through the public origin. If any BB page is visible, stop Funnel immediately.
4. In Foundry **Settings**, set **Public webhook gateway origin** to the HTTPS origin Funnel printed, including the port, such as `https://hooks.example.com:8443`. No path, credentials or query. Without an origin, the UI copies only the path. Changing it later does not reconfigure the network or update senders.

Before accepting live traffic on your own deployment, check HTTPS termination, rate limits, raw body preservation, path isolation and one real signed delivery.

### What the gateway does

- Accepts only `POST /hooks/<lowercase-v4-uuid>`. Everything else returns 404 without reaching BB.
- Drops cookies, caller-supplied routing headers and internal token headers.
- Moves a bearer token from `Authorization` to `X-Foundry-Bearer`.
- Forwards the original bytes and allowlisted headers to `/api/v1/plugins/foundry/http/webhook` on loopback, with the webhook ID in `X-Foundry-Webhook`.

The webhook ID is public. BB verifies the signature or token before decoding the body. Turn off body, header and signature logging at every hop. [`tests/ingress.test.ts`](https://github.com/techsquidtv/bb-plugins/blob/main/plugins/foundry/tests/ingress.test.ts) runs the gateway in front of a test host and checks path isolation, header stripping, byte-for-byte forwarding and size limits. The gateway shares its limits and header allowlist with the plugin through [`src/webhooks/limits.ts`](../src/webhooks/limits.ts).

## Connect a webhook

1. In **Catalog → Integrations**, create a [GitHub](github.md) or [custom](custom-webhooks.md) webhook. For [Sentry](sentry.md), choose **Connect a Sentry project** instead; the rest of this step does not apply.
2. Enter a name, a unique high-entropy secret and at least one allowed BB project and resource.
3. Save it disabled, copy the URL, enable reception and configure the sender.
4. Verify a signed delivery in **Recent deliveries** before enabling automatic actions.

You can also connect a resource from the trigger editor. See [Connect a webhook resource](guide.md#connect-a-webhook-resource).

**Recent deliveries** shows whether a request arrived and was accepted. **Activity → Event history** shows whether a trigger matched. An authenticated event outside the webhook's scope is acknowledged and marked rejected.

## Test delivery

Open **Test webhook** on an enabled webhook and run the displayed command from `plugins/foundry`, after `pnpm install` at the workspace root:

```sh
node examples/test-webhook.ts standard "$WEBHOOK_URL"
```

Use `standard`, `hmac`, `bearer`, `github` or `sentry` to match the webhook. The helper prompts for the credential with hidden input, accepts only HTTPS and refuses redirects. Check the destination before entering a credential. A bearer token is sent to that address as-is.

The test body is `{"bbWebhookTest":true}`. After authentication, the receiver records a **test** delivery with zero matches and does nothing else. Expect HTTP 204 and a new **test** row. This checks the gateway and credential only. To check mapping and routing, enable a record-only trigger and send a real event.

## Credentials and rotation

Use **Generate secret** when the sender accepts your own key. Copy it before saving and clear the clipboard afterwards. Sentry supplies its own client secret.

**Edit or rotate secret** revokes the old credential immediately. For a planned rotation of an enabled signed webhook, you can allow the old key for ten minutes:

1. Rotate with the overlap and leave scopes unchanged.
2. Update the sender and verify a delivery with the new key.
3. Save another edit to end the overlap early. Disabling, editing again or reloading the plugin also ends it.

Deliveries signed with the old key are marked and don't count as verifying the new one. Bearer rotation is always immediate. Skip the overlap if a key may be compromised.

Rotation clears delivery history but keeps triggers and grants. Review deliveries missed during rotation.

## Changing access

Editing or rebinding a trigger creates a new disabled revision. Disabling a webhook or removing a scope disables the affected triggers and cancels unsent actions. Restoring access requires enabling those triggers again. Before deleting a webhook, rebind or discard its triggers, including archived ones.

## Backup and recovery

Close public ingress before backing up. A consistent backup includes the [database](data.md), the plugin's credential files and protected settings. The database alone cannot restore credentials.

To recover, restore the matching plugin build and the full backup. Reconcile Tasks writes and rotate restored credentials before reopening ingress. Then send a signed delivery, redeliver it, and check that each trigger made only one decision.
