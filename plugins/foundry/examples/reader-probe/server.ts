import { cliCommand, defineCli, PluginCliError, type BbPluginApi, type PluginCliContext } from "@get-bb/plugin-sdk";
import { createFoundryClient, CursorExpiredError } from "bb-plugin-foundry/client";

/**
 * A minimal Foundry consumer. It reads on demand, prints firings and checkpoints only when asked,
 * so an operator can observe at-least-once delivery. It never acts on a firing.
 */
export default function readerProbe(bb: BbPluginApi) {
  const foundry = createFoundryClient(bb);
  const db = bb.storage.database();
  db.exec(`CREATE TABLE IF NOT EXISTS project_checkpoints (
    projectId TEXT NOT NULL,
    subscriptionId TEXT NOT NULL,
    cursor TEXT NOT NULL,
    PRIMARY KEY (projectId, subscriptionId)
  )`);
  const load = db.prepare<[string, string], { cursor: string }>(
    "SELECT cursor FROM project_checkpoints WHERE projectId = ? AND subscriptionId = ?",
  );
  const save = db.prepare<
    [string, string, string]
  >(`INSERT INTO project_checkpoints (projectId, subscriptionId, cursor) VALUES (?, ?, ?)
    ON CONFLICT (projectId, subscriptionId) DO UPDATE SET cursor = excluded.cursor`);
  const clear = db.prepare<[string]>("DELETE FROM project_checkpoints WHERE projectId = ?");

  async function projectOf(explicit: string | undefined, ctx: PluginCliContext) {
    const projectId =
      explicit ??
      (ctx.projectId || undefined) ??
      (ctx.threadId ? (await bb.sdk.threads.get({ threadId: ctx.threadId })).projectId : undefined);
    if (!projectId) throw new PluginCliError("No project.", { code: "project_required", hint: "Pass --project <id>." });
    return projectId;
  }

  const print = (value: unknown) => ({ exitCode: 0, stdout: JSON.stringify(value, null, 2) });
  const project = { type: "string", description: "BB project ID" } as const;

  bb.cli.register(
    defineCli({
      name: "reader-probe",
      summary: "Read Foundry firings granted to this plugin",
      commands: {
        status: cliCommand({
          summary: "List this plugin's grants and saved checkpoints",
          options: { project },
          run: async ({ options }, ctx) => {
            const projectId = await projectOf(options.project, ctx);
            const { subscriptions } = await foundry.subscriptions({ projectId });
            return print(
              subscriptions.map(({ subscriptionId, triggerId, type, revision, state }) => ({
                subscriptionId,
                triggerId,
                type,
                revision,
                state,
                checkpointed: load.get(projectId, subscriptionId) !== undefined,
              })),
            );
          },
        }),
        read: cliCommand({
          summary: "Read one page per active grant from its checkpoint",
          options: {
            project,
            commit: { type: "boolean", description: "Save each validated page's next cursor" },
            subscription: { type: "string", description: "Read one grant, including a revoked one, by ID" },
          },
          run: async ({ options }, ctx) => {
            const projectId = await projectOf(options.project, ctx);
            const { subscriptions } = await foundry.subscriptions({ projectId });
            const grants = options.subscription
              ? [
                  {
                    subscriptionId: options.subscription,
                    initialCursor: subscriptions.find((grant) => grant.subscriptionId === options.subscription)
                      ?.initialCursor,
                  },
                ]
              : subscriptions.filter(({ state }) => state === "active");
            const pages = [];
            for (const { subscriptionId, initialCursor } of grants) {
              const cursor = load.get(projectId, subscriptionId)?.cursor ?? initialCursor;
              if (!cursor) {
                pages.push({ subscriptionId, error: "no_cursor" });
                continue;
              }
              try {
                const page = await foundry.read({ subscriptionId, cursor, limit: 25 });
                if (page.firings.some(({ event }) => event.projectId !== projectId)) {
                  pages.push({ subscriptionId, error: "project_mismatch" });
                  continue;
                }
                if (options.commit) save.run(projectId, subscriptionId, page.nextCursor);
                pages.push({
                  subscriptionId,
                  hasMore: page.hasMore,
                  committed: options.commit,
                  firings: page.firings.map(({ id, event }) => ({
                    id,
                    type: event.type,
                    subject: event.subject,
                    occurredAt: event.occurredAt,
                  })),
                });
              } catch (error) {
                const code =
                  error instanceof CursorExpiredError
                    ? error.code
                    : error instanceof Error && "code" in error
                      ? String(error.code)
                      : "read_failed";
                pages.push({ subscriptionId, error: code });
              }
            }
            return print(pages);
          },
        }),
        reset: cliCommand({
          summary: "Forget saved checkpoints for this project",
          options: { project },
          run: async ({ options }, ctx) => print({ cleared: clear.run(await projectOf(options.project, ctx)).changes }),
        }),
      },
    }),
  );
}
