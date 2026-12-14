import { cliCommand, PluginCliError } from "@get-bb/plugin-sdk";
import type {
  BbPluginApi,
  PluginCliCommand,
  PluginCliConstraint,
  PluginCliContext,
  PluginCliOption,
  PluginCliPositional,
  PluginCliResult,
  PluginCliRunInput,
} from "@get-bb/plugin-sdk";
import { catalog } from "../core/catalog";
import { errors, isErrorCode, TriggerError } from "../core/errors";
import { requireProject } from "../project";
import { taskPlan } from "../core/tasks";
import type { ConfigInput } from "../service";

export const json = { type: "boolean", description: "Print machine-readable JSON" } as const;
const projectOptions = {
  json,
  project: { type: "string", description: "BB project ID (required outside a project thread)" },
} as const;
export const ref = [{ name: "trigger", description: "Trigger name or ID", required: true }] as const;
export const webhook = { type: "string", description: "Webhook ID from webhooks" } as const;
export const revision = {
  type: "integer",
  min: 1,
  max: Number.MAX_SAFE_INTEGER,
  required: true,
  description: "Expected trigger revision; run show to find it",
} as const;
export const event = { type: "string", required: true, description: "Event ID from activity or events" } as const;
export const planOption = {
  type: "string",
  placeholder: "json",
  description: "Full Tasks plan as JSON; see the Foundry skill for fields",
} as const;
export const where = {
  type: "string",
  repeatable: true,
  placeholder: "field=value",
  description: "Condition on an event field; repeat for AND. Run describe <type> for fields",
} as const;
export const pageOptions = {
  limit: { type: "integer", min: 1, max: 100, default: 25, description: "Page size (1–100; default 25)" },
  cursor: { type: "string", description: "Continue from a previous page's nextCursor" },
} as const;

/** Convert expected failures to CLI errors with the shared message and hint. */
export async function run<T>(
  operation: () => T | Promise<T>,
  asJson: boolean,
  note?: (value: T) => string | undefined,
): Promise<PluginCliResult> {
  let value: T;
  try {
    value = await operation();
  } catch (error) {
    if (!(error instanceof Error) || error instanceof PluginCliError || !isErrorCode(error.message)) throw error;
    const { message, hint } = errors[error.message];
    const details = error instanceof TriggerError && error.details ? ` ${JSON.stringify(error.details)}` : "";
    throw new PluginCliError(message + details, { code: error.message, hint });
  }
  const body = JSON.stringify(value, null, asJson ? 0 : 2);
  const text = asJson ? undefined : note?.(value);
  return { exitCode: 0, stdout: text ? `${body}\n${text}` : body };
}

export function parsePlan(input: string | undefined) {
  if (input === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    throw new TriggerError("invalid_task_plan");
  }
  const parsed = taskPlan.safeParse(value);
  if (!parsed.success) throw new TriggerError("invalid_task_plan");
  return parsed.data;
}

export function conditions(filters: readonly string[]): ConfigInput {
  const config: ConfigInput = {};
  for (const filter of filters) {
    const operator = filter.indexOf("=");
    const field = filter.slice(0, operator);
    if (operator < 1 || (Object.hasOwn(config, field) && config[field] !== filter.slice(operator + 1))) {
      throw new TriggerError("invalid_config", { filter });
    }
    config[field] = filter.slice(operator + 1);
  }
  return config;
}

export function template(value: string) {
  const [templateId = "", version] = value.split("@");
  const latest = catalog
    .filter((entry) => entry.id === templateId)
    .map((entry) => entry.version)
    .sort((a, b) => b - a)[0];
  return { id: templateId, version: version === undefined ? (latest ?? 0) : Number(version) };
}

type Options = Record<string, PluginCliOption>;
type Positionals = readonly PluginCliPositional[];
type ProjectOptions = typeof projectOptions;
/** What a project command's `run` receives besides the project. `flag` repeats an explicit --project. */
type ProjectArgs<O extends Options, P extends Positionals> = PluginCliRunInput<ProjectOptions & O, P> & {
  flag: string;
};

/**
 * Build commands that act in one BB project. Each takes --project and --json, resolves the project
 * from the flag or the invoking thread, and prints the result with `projectId` first.
 */
export function projectCommands(bb: BbPluginApi) {
  async function project(explicit: string | undefined, ctx: PluginCliContext) {
    let contextual = ctx.projectId || undefined;
    if (explicit === undefined && !contextual && ctx.threadId) {
      contextual = (await bb.sdk.threads.get({ threadId: ctx.threadId, ...(ctx.signal ? { signal: ctx.signal } : {}) }))
        .projectId;
    }
    const projectId = explicit ?? contextual;
    if (projectId === undefined) throw new TriggerError("project_required");
    await requireProject(bb, projectId, ctx.signal);
    return { projectId, flag: projectId === contextual ? "" : ` --project '${projectId.replaceAll("'", "'\\''")}'` };
  }

  return function projectCommand<
    T extends object,
    const O extends Options = Record<never, never>,
    const P extends Positionals = readonly [],
  >(command: {
    summary: string;
    description?: string;
    positionals?: P;
    options: O;
    constraints?: readonly PluginCliConstraint[];
    run: (projectId: string, args: ProjectArgs<O, P>, ctx: PluginCliContext) => T | Promise<T>;
    /** Text after the human-readable output, such as an empty-state hint. */
    note?: (value: T) => string | undefined;
  }): PluginCliCommand {
    const { run: action, note, options, ...rest } = command;
    return cliCommand<ProjectOptions & O, P>({
      ...rest,
      options: { ...options, ...projectOptions },
      run: (input, ctx) => {
        const { project: explicit, json: asJson } = input.options;
        return run(
          async () => {
            const { projectId, flag } = await project(explicit, ctx);
            return { projectId, ...(await action(projectId, { ...input, flag }, ctx)) };
          },
          asJson,
          note,
        );
      },
    });
  };
}
