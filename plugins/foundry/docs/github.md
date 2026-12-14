# GitHub

A GitHub webhook receives signed **Issues** and **Pull requests** events for a repository on one URL. Each event family needs its own permission: Issues access does not grant Pull requests access.

## Connect a repository

1. Set up the [gateway](webhooks.md).
2. In **Catalog → Integrations → GitHub → Connect a repository**, enter a name, a unique random secret, the BB project, the numeric repository ID and the event family. To allow both families, add a second row for the same project and repository.
3. Save, copy the public URL and enable reception.
4. In the GitHub repository, open **Settings → Webhooks → Add webhook**:
   - Payload URL: the HTTPS URL, without a query or trailing slash
   - Content type: `application/json`
   - Secret: the same secret
   - SSL verification: enabled
   - Events: **Let me select individual events**, then **Issues**, **Pull requests** or both
5. Check GitHub's **Recent Deliveries** for a `ping` that returned `204`. A ping records a delivery but never fires a trigger.

Find a repository ID with `gh api repos/OWNER/REPO --jq .id`. Keep the secret out of URLs, trigger names and logs.

To verify matching, enable a trigger for the repository, open a test issue, add the `bug` and `triaged` labels, and check **Activity → Event history**.

## Create a trigger

Pick **Review new pull requests** (or another GitHub template) in the catalog, or use the CLI:

```sh
bb foundry create review-pr --on github.pull_request --webhook "$WEBHOOK_ID" \
  --where repositoryId=123 --where action=opened
bb foundry test review-pr --sample
bb foundry enable review-pr --revision 1
```

`authorId` filters by the issue or pull request creator. For a pull request from a fork, `repositoryId` is the destination repository. Foundry never checks out or runs contributed code. Treat its content as untrusted.

## What is recorded

| GitHub event | Recorded action |
| --- | --- |
| `issues.opened` | `opened`, including issues opened with labels |
| `issues.labeled` | `triaged`, when the added label is `bug` or `triaged`, both labels are now present, and the issue is open |
| `pull_request.opened` | `opened`, including drafts |
| `pull_request.closed` | `merged` if merged, otherwise `closed` |

Other labels, reopening, label removal and pull request synchronization are ignored. See [GitHub webhook events](https://docs.github.com/en/webhooks/webhook-events-and-payloads).

Only these fields are kept:

| Event | Subject | Data |
| --- | --- | --- |
| Issue | `issue.id` | `repositoryId`, `authorId` (the creator, even if someone else adds the label), `issueNumber`, `action` |
| Pull request | Pull request ID | `repositoryId`, `authorId`, `pullRequestNumber`, `action` |

Titles, descriptions, usernames, label text and raw payloads are discarded and never logged.

## Verification and deduplication

The receiver checks [GitHub's SHA-256 signature](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) over the raw bytes before parsing. The signature covers only the body, so a replayed delivery still authenticates. Foundry therefore deduplicates by what happened rather than by delivery ID:

- Issues: webhook, BB project, repository, issue ID and action.
- Pull requests: pull request ID and action, plus the closing time for closures. Closing again after reopening counts as a new event.

## Troubleshooting

Responses have empty bodies. `204` acknowledges a delivery, including ignored events. Check **Activity → Event history** for matches.

| Status | Check |
| --- | --- |
| 400 | No query string. Event header, content length, UTF-8 JSON and required fields. |
| 401 | Shared secret, `sha256=` signature, unchanged payload bytes |
| 408 | The body took more than one second |
| 413 | Body over 256 KiB or longer than its declared length |
| 415 | Send uncompressed `application/json`, optionally with a UTF-8 charset |
| 500 | Capture failed. Check storage before redelivering. |
| 503 | The secret is missing or unreadable |

To rotate the secret, update both ends and verify a new delivery. Redeliver anything that failed meanwhile from GitHub. There is no polling recovery.
