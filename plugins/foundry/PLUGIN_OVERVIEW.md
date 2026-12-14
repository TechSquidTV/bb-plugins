Create a worker with your own instructions, description, icon and model. Find it by name or description and run it from its card or a conversation. Link worker definitions to a repository with Open Factory Spec 0.1. Review scheduled and GitHub requests before running them.

Start with a disabled draft in one BB project. Choose a template or build a rule, test it against a sample or a recorded event, and review the result before enabling it.

## Choose an event

- Match thread creation and failure, a schedule, or task changes from a compatible Tasks publisher.
- Receive GitHub issues and pull requests, Sentry issues or custom webhooks through a dedicated gateway.

## Decide what happens

Keep a record of each match, propose a task for review or create tasks automatically. Task actions require BB Tasks. Delegating a task requires an approved preset. Direct worker runs work without Tasks. The Activity view shows what matched, which conditions failed and which proposals need review.

## Control access

Grant an installed plugin access to future matches for a specific revision. Editing creates a disabled revision that needs new approvals. Review mapped webhook fields before sharing them. Foundry stores event metadata on the BB server and excludes thread prompts and transcripts.

Read the [setup guide](https://github.com/techsquidtv/bb-plugins/tree/main/plugins/foundry) and [privacy notes](https://github.com/techsquidtv/bb-plugins/blob/main/plugins/foundry/docs/privacy.md).
