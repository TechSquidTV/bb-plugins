# Workers

Under **Workers**, choose **New worker** to save a reusable definition in the global library. Start with Code Reviewer or Test Engineer in **Catalog**, or create a worker from scratch. Choose the provider, model and reasoning in BB’s model picker, then edit the instructions. Workers use the default service tier. A worker ID becomes a directory name, so choose a stable lowercase ID before saving.

Give the worker a short description to help others decide when to run it. Use **Icon and color** to personalize its card. The instructions define the work. The description is kept out of the prompt. Search matches the name, ID and description. Each project card shows the last retained run and its start time. Expand the trigger count to open individual triggers and review outdated bindings.

## Use a library worker

Choose **Run** on a worker card and select a project in the preview. A one-off run uses the displayed library revision and the project default destination. It records activity without adding a project worker or writing factory files. Expand the project count to see recent usage and saved project revisions. Choose **Run project revision** there to use a project's saved execution settings.

Saving a trigger binding adds the selected worker to the project if needed. Use **History → Pin this revision** to explicitly add or update a factory worker. Check the replacement warning if the project already has that ID. Linked projects can write a worker file.

The library stores instructions, appearance, description, provider, model and reasoning. Each project keeps its own worker revision numbers, execution settings, primary role, approvals, trigger bindings, run history and factory files. Editing a library worker leaves existing pins unchanged. Pinning an update preserves the project role and execution settings and requires fresh approval for affected bindings.

Existing and imported workers stay in their project. Use **Copy to library** to review a new global draft. Choose a unique library ID and remove private references before saving. Under **Project settings**, changing shared fields makes a project-specific copy. Changes to execution settings or primary role alone preserve the pin.

Use `bb foundry library list --json` for global definitions and `bb foundry workers list --json` for the selected project's runnable revisions. Use `bb foundry workers run` with `--library` and a library revision for a one-off run. Omit the flag for a saved project revision.

### Primary worker

The first worker in each project becomes the primary worker. Under **Settings → Workers → Factory settings**, choose another worker and select **Change primary worker** to confirm. Foundry creates a revision for each of the two workers. Their existing triggers keep their targets and need fresh binding approval. A linked project also rewrites both worker files. Keep a Git backup. If a write is interrupted, inspect both files, ensure exactly one declares `workerRole: foreman`, then preview and approve the repository.

The primary worker maps to the Open Factory Spec foreman. It supplies the provider and model defaults for generated exports. In a factory being imported, its foreman receives automations that omit a target. Other new workers use `custom`. Foundry preserves imported specialist roles during edits and restores them when a worker stops being primary. Selecting a primary worker does not start or delegate work.

**Run** opens a request preview. Review the instructions, request and destination before confirming. Select a permission mode for this run. The initial choice is Auto. Foundry checks provider support and the machine limit before starting a separate BB thread. Activity records the requested permission. Full access never carries over to future runs. This can change files and consume paid model usage. Instructions asking for a read-only review do not enforce a sandbox. Foundry sends instructions and the brief as one prompt. It does not install a provider system prompt.

## Execution

**Automatic** keeps the current thread’s environment when available. Manual runs and approved events use BB’s project default. To pin a destination, choose a machine and workspace in **Execution settings**. The run dialog shows the resolved destination. BB receives the reviewed machine and checkout path. A changed default requires a fresh review. Host-based checkout runs need a project source on a connected machine. Changing machines preserves the workspace, base branch and workspace inputs.

- Choose **Project checkout** for shared files or **New worktree** for an isolated checkout. A worktree starts from the default branch unless you select another base. Uncommitted changes stay in the original checkout.
- Choose an installed environment provider for other workspaces. Foundry shows fields for simple string, number, boolean and choice settings. Use **Edit JSON** for advanced settings. Nested schemas open directly as JSON. Foundry checks provider JSON inputs before saving and again before launch. Use only non-secret settings and credential references. BB and installed plugins can read these settings.
- New machines appear when BB has a provisioning provider. Each run needs separate approval and can incur charges. A new machine needs a Git remote for a project checkout. BB provisions the machine with the thread. Model and permission choices use the project catalog until that machine exists.
- Server providers run on the BB server and choose their own workspace. They cannot guarantee a pinned machine.

Execution settings belong to the BB worker revision. They stay out of OFS exports and survive repository updates for the same worker ID. Changing only execution settings leaves the linked file untouched. **Activity → Worker runs** and thread Info show the requested location and the actual environment reported by BB. While BB provisions an environment, the receipt labels the requested destination as pending. Foundry checks again when the thread becomes active or finishes and when you open **Worker runs** or thread Info. These checks never restart the worker. If BB returns a different environment or machine, the receipt warns you and preserves both identities. Check the thread before continuing because work may have started. If provisioning fails or a run ends in failure or cancellation without a confirmed destination, Foundry marks the environment unconfirmed and stops retrying.

## Writing instructions

The Instructions box uses BB’s composer. For project files and project command completion, edit a project worker. Type `@` to select a project, thread, section, workspace file or plugin reference. Use `/` for the selected provider’s commands and skills, or `$` for skills. Choose with the arrow keys and Enter or Tab. Escape dismisses the suggestions. Selecting a command inserts a reference. BB and the target provider handle it at execution time.

Submitting the Instructions box or clicking **Save worker** saves a revision without starting a thread. Use Shift+Enter for a newline. Uploaded attachments, thread-storage files, scheduled sends and other plugins’ submission actions cannot be saved. Review any referenced resources before running. Their contents may change independently of the saved instructions.

Export includes the references in `x-bb.mentions`, including IDs, names, labels and UTF-16 ranges. Check these before sharing a factory. When editing Markdown outside BB, keep the ranges aligned with the trimmed body or remove the metadata and reselect the references in BB.

## From a thread

Use **Run worker** from the thread menu for a saved or global worker without changing the chat draft. Worker threads link back to Foundry above the composer. The thread Info tab shows the worker, revision, requested permissions and origin while the run record is retained.


In an existing thread, pick a worker from the Workers section of the native mention picker. Type a request alongside the pill.

- **Run with saved model** opens the same preview as manual Run. Select **Use this thread’s environment** to override a saved machine for one run. Check the destination before including a diff. The parent selection and draft stay in place. Open the result from the confirmation or **Activity → Worker runs**.
- **Insert instructions in this thread** replaces the pill with visible text you can review before sending with the current model. This is ordinary chat and has no separate worker receipt.
- Normal Send does not launch a worker. Use a single worker pill without other mentions or attachments. Reselect after a revision change.

To review dirty code from a thread with an environment, use **Preview uncommitted diff**. Switch between Unified, Split and Raw to check the actual text, including whether all intended files are present. The Git plugin controls which changes it returns. Foundry refuses truncated or binary patches and rechecks the selected digest before starting. No transcript is copied. The provider still has its normal access to the chosen environment.

## From a trigger

The Foundry navigation badge counts pending requests across your projects. Review them under **Activity → Worker runs**.

1. In **Automations**, create a disabled GitHub pull request or schedule trigger. Choose **Record matches only**. For GitHub, first configure the [signed webhook](github.md).
2. Find **Connect a worker** in its details. Choose a worker and save the invocation instructions. Foundry pins the revision when you save. This applies to future matches only. A Tasks plan must be removed before binding.
3. Use Test to check the matcher, then enable the trigger. A match records evidence and creates a review opportunity. It never automatically starts the worker.
4. In **Activity → Worker runs**, choose the project and review the request. GitHub supplies projected IDs and the PR number. Supply the exact change or a trusted comparison reference in the request. Foundry does not fetch the PR diff, submit comments or merge a PR on its own.
5. Confirm once. A delivery marked unknown may already have started. Check existing threads before creating a new request. Idle means BB reported the thread went idle. The model in history is the requested model. Check the thread for actual output.

Use **Older requests** and **Newer requests** to page through approvals. To stop requesting a worker, disable the trigger and choose **Disconnect worker**. This leaves the worker, trigger and completed runs intact.

Project worker edits invalidate prior bindings. Disable the trigger, review the changed instructions in History, save a new binding and enable again. Editing the trigger creates a new revision that also requires a new binding. Pending opportunities depend on retained events, the active revision and the global pause. A fresh binding starts at the current ledger position.

## Factory files

Foundry implements a subset of [Open Factory Spec 0.1](https://github.com/warpdotdev/open-factory-spec/tree/a2e08ab586c0c962b19a74cec89781c8bd6f88fa). The bundled schemas are covered by [Warp's MIT license](../OFS-LICENSE).

Only project workers are included in factory files. Open **Settings → Workers → Factory settings** and choose **View factory files** to inspect the generated YAML and Markdown in BB’s read-only source viewer. The preview does not write files. The CLI uses the invoking project or an explicit `--project`. To create files in a new `.foundry` directory on the project's default source machine, run the export before connecting a trigger.

```sh
bb foundry factory export --json
bb foundry factory export --write
bb foundry factory sync --json
bb foundry factory sync --approve <reviewed-token>
```

Use **Preview repository** to open live file links in BB. Review the source path, diff and all instructions before approving. You can also link an existing worker tree through **Link repository**. Linking pins the machine, root and file digest. Future editor saves rewrite that worker file with explicit effective settings. Keep a Git backup, since YAML comments and formatting may change. External changes block project worker runs until you preview and approve again. Worker removal, renames and switching a linked root are unsupported. Restore missing files before continuing. A failed multi-file export can leave a partial directory. Review it before retrying. Imports and exports support up to 100 workers and 100 automations. Foundry validates the entire generated factory before creating the export directory. Each file, including serialized frontmatter, must fit in 64 KiB of UTF-8. Foundry checks this before writing. No Git changes are committed automatically.

For a one-time import, preview with `bb foundry factory import --json`. Review the workers, disabled automations, schedules, filters, invocation instructions, and webhook requirements. For GitHub, include `--webhook <id>` when previewing. Repeat the command with the same options and `--approve <token>` from that preview. Changing files, project or webhook requires a new preview. This copies definitions into a project with no workers and does not link the source. Imports never activate a trigger. The optional `--files` argument accepts a JSON map of relative paths to file contents. Never include secrets.

| Supported resource | Restrictions |
| --- | --- |
| factory.yaml | Version "0.1", name, empty repositories list and explicit workerDefaults.harness type and model. Select the execution project in BB |
| workers/ID/worker.md | Exactly one foreman, path-based IDs, Markdown instructions, optional description, x-bb metadata and harness overrides. Omitted values inherit. Null type or model inherits and null reasoning clears |
| automations/ID/automation.md | One-time import and export only. One trigger per worker binding. Five-field UTC cron or GitHub pull_request_opened with repositoryId and optional authorId string filters. Omitted worker targets the foreman. Exports are disabled |
| Local BB rules | Tasks, record-only rules, named-zone schedules and connection credentials remain local |

The repository link handles workers only. Generated exports normalize the factory name and settings. Worker descriptions use standard frontmatter. The `x-bb` extension stores the display title, icon, color, mention metadata and a previous specialist role while primary. A binding that cannot be represented safely blocks the combined export. Unsupported trees, including runners, network policy, skills, blueprint stages and unknown filter fields, are rejected. Foundry does not claim full OFS compliance.
