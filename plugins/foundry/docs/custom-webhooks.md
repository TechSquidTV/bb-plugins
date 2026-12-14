# Custom webhooks

A custom webhook accepts JSON events from one sender that uses one credential and one payload shape. It can allow several event names on the same URL, such as `deployment.started` and `deployment.finished`. Each trigger matches one event name. Use separate webhooks for different permissions, secrets or mappings.

## Set up

This example matches failed deployments:

```json
{
  "id": "msg_123",
  "type": "deployment.finished",
  "data": { "status": "failed", "environment": "staging" },
  "version": 42
}
```

1. Set up the [gateway](webhooks.md).
2. Open **Catalog → Integrations → Custom webhook → Connect an event**. Name the sender, choose [authentication](#authentication) and enter a unique random credential. Authentication and mappings can't change after saving. The credential, projects and event names can.
3. Open **Preview JSON mapping**, paste a redacted sample, and pick or type paths. For this example:

   | Output | Path |
   | --- | --- |
   | Event name | `type` |
   | Status | `data.status` |
   | Resource | `data.environment` |
   | Value | `version` |
   | Delivery ID (HMAC and bearer only) | `id` |

4. Allow the event name `deployment.finished` in the BB project. Save, copy the URL and enable reception.
5. Check authentication with [Test webhook](webhooks.md#test-delivery). Then POST a real event with `Content-Type: application/json` and check **Recent deliveries**. A 204 can also mean a duplicate or an event name that isn't allowed.
6. Create and enable a trigger, send a new event with a new ID, and check **Activity → Event history**.

```sh
bb foundry webhooks --json
bb foundry create deploy --on custom.webhook --webhook "$WEBHOOK_ID" \
  --where eventName=deployment.finished --where status=failed
bb foundry test deploy --sample
bb foundry enable deploy --revision 1
```

## Authentication

| Method | Sender sends | Freshness |
| --- | --- | --- |
| [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) (default) | `webhook-id`, `webhook-timestamp`, `webhook-signature` | Timestamp within five minutes |
| HMAC-SHA256 | `X-Webhook-Signature-256: sha256=<hex>` over the exact body, using the literal secret | None |
| Bearer | `Authorization: Bearer <token>` over HTTPS | None |

**Standard Webhooks** uses a `whsec_` key holding canonical base64 of 16–64 random bytes. Sign `<id>.<timestamp>.<body>` with HMAC-SHA256 using the decoded key and send `v1,<base64 digest>`. The header may list several space-separated signatures, and one must match. On retry, keep the ID and re-sign with a new timestamp.

**HMAC** secrets and **bearer** tokens are 16–1024 printable ASCII characters without spaces. Use a random URL-safe token for bearer. Both require the delivery ID in the body.

**Bearer** proves only that the sender holds the token, and anyone with it can submit any body within scope. Foundry therefore allows recording and review only, never automatic task creation. Keep header logging off at every hop, and review grants separately because a reader plugin can act on a firing. No OIDC or JWT claims are checked.

Delivery IDs are 1–200 ASCII letters, digits, `_`, `-` or `:` and must be unique per event name. Foundry hashes them and deduplicates for 90 days per webhook, project and event name. HMAC and bearer have no freshness check, so an old delivery can be accepted again once deduplication expires.

## Field contract

A payload maps to four outputs: `eventName`, `status`, `resource` and `value`. Every other field is discarded.

- **Paths:** up to eight dot-separated keys of ASCII letters, digits, `_` or `-`, 160 characters in total. Prototype keys such as `__proto__` are not allowed.
- **Values:** strings, numbers and booleans. Numbers and booleans become strings. Objects, arrays, nulls, missing mapped fields and unsafe integers fail validation.
- **Event name:** starts with a letter or digit, then letters, digits, `_`, `.`, `:` or `-`, up to 96 characters.
- **Other outputs:** up to 256 characters, no control or format characters. Unmapped outputs are empty strings.

Only mapped outputs can be filtered or used as [task variables](tasks.md#variables). Saving a template that uses an unmapped field fails with `invalid_template`. A mapped value can still be blank, so include fixed text in titles. When rebinding a trigger to another webhook, clear filters the new one can't supply.

Filters are exact and case-sensitive. Mapped values appear in Activity, reader results and tasks, so map only non-sensitive metadata and treat values as untrusted. Task titles and instructions [mark these values](tasks.md#variables) where they insert them.
