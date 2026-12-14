# Working on Foundry

Read README.md, docs/trigger-contract.md and docs/privacy.md before changing behavior, and docs/ui.md before changing the panel.

- Keep matching and schemas in src/core free of BB imports. Share runtime schemas across CLI, storage and RPC. Use strict TypeScript, no explicit any and narrow untrusted input at the boundary.
- A firing records a match. Consumers own execution. Never invoke a shell, dispatch work or expose thread content from a lifecycle listener.
- Bind grants to host-supplied plugin identity. Test revocation, project isolation and reload with the SDK host before changing reads.
- Document user-facing behavior in docs/guide.md, docs/tasks.md or docs/cli.md, and keep each fact in one page. Document every persisted field in docs/data.md. Keep the event projection allowlisted. Never log raw errors or payloads from capture.
- Follow the [workspace rules](../../AGENTS.md) for checks and releases. Keep the typed client, its imported schemas and the reader probe working from the packed plugin. Use fake hosts and local fixtures for verification.
