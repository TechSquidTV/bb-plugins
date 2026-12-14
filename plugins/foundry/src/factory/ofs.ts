import { Ajv2020 } from "ajv/dist/2020";
import { parseDocument, stringify } from "yaml";
import { z } from "zod";
import common from "./schemas/common.schema.json";
import factory from "./schemas/factory.schema.json";
import worker from "./schemas/worker.schema.json";
import automation from "./schemas/automation.schema.json";
import { definition, roles, settings, files, factoryLimits, type Files, type Definition } from "./contract";
import { definition as condition } from "../core/sources";
import { nextRuns } from "../core/schedule";
import { triggerName } from "../core/model";
import { TriggerError } from "../core/errors";

const ajv = new Ajv2020({ strict: false, ownProperties: true });
ajv.addSchema(common, "common.schema.json");
const schemas = { factory: ajv.compile(factory), worker: ajv.compile(worker), automation: ajv.compile(automation) };
function invalid(): never {
  throw new TriggerError("unsupported_factory");
}
function read(text: string, kind: keyof typeof schemas) {
  const doc = parseDocument(text, { uniqueKeys: true, stringKeys: true });
  if (doc.errors.length || doc.warnings.length) invalid();
  const obj: unknown = doc.toJS({ maxAliasCount: 0 }) ?? {};
  if (!schemas[kind](obj)) invalid();
  return obj;
}
const header = z.strictObject({
  description: z.string().nullish(),
  workerRole: roles.nullish(),
  harness: settings
    .partial()
    .extend({ type: z.string().nullish(), model: z.string().nullish(), reasoningLevel: z.string().nullish() })
    .optional(),
  "x-bb": z
    .strictObject({
      title: definition.shape.title,
      mentions: definition.shape.mentions,
      icon: definition.shape.icon,
      color: definition.shape.color,
      previousRole: definition.shape.previousRole,
    })
    .optional(),
});
const root = z.strictObject({
  schemaVersion: z.literal("0.1"),
  name: z.string(),
  description: z.string().nullish(),
  repositories: z.array(z.never()).length(0),
  workerDefaults: z.strictObject({ harness: settings.extend({ reasoningLevel: z.string().optional() }) }),
});
const automationHeader = z.strictObject({
  worker: triggerName.optional(),
  enabled: z.boolean().optional(),
  triggers: z.tuple([
    z.union([
      z.strictObject({
        provider: z.literal("github"),
        event: z.literal("pull_request_opened"),
        filter: z.strictObject({ repositoryId: z.string(), authorId: z.string().optional() }),
      }),
      z.strictObject({
        provider: z.literal("schedule"),
        event: z.literal("cron_fired"),
        schedule: z.strictObject({ cron: z.string() }),
      }),
    ]),
  ]),
});
function frontmatter(text: string, kind: "automation" | "worker") {
  const match = /^---\n([\s\S]*?)^---(?:\n|$)([\s\S]*)/m.exec(text.replace(/\r\n?/g, "\n"));
  if (!match || match.index !== 0) invalid();
  return { meta: read(match[1] ?? "", kind), body: definition.shape.instructions.parse(match[2]) };
}
function parseAutomation(path: string, text: string) {
  const name = triggerName.parse(/^automations\/([^/]+)\/automation\.md$/.exec(path)?.[1]);
  const { meta, body } = frontmatter(text, "automation");
  const {
    triggers: [rule],
    worker,
  } = automationHeader.parse(meta);
  const trigger = condition.parse(
    rule.provider === "schedule"
      ? { type: "cron.tick", config: { cron: rule.schedule.cron, timeZone: "UTC" } }
      : { type: "github.pull_request", config: { action: "opened", ...rule.filter } },
  );
  if (trigger.type === "cron.tick") nextRuns(trigger.config, new Date());
  return { name, worker, trigger, brief: body };
}
export function parseFactory(tree: Files) {
  try {
    const defaults = root.parse(read(tree["factory.yaml"] ?? "", "factory")).workerDefaults.harness;
    const workers: Definition[] = [];
    const automations: ReturnType<typeof parseAutomation>[] = [];
    for (const [path, text] of Object.entries(tree)) {
      if (path === "factory.yaml") continue;
      if (path.startsWith("automations/")) {
        automations.push(parseAutomation(path, text));
        continue;
      }
      const name = triggerName.parse(/^workers\/([^/]+)\/worker\.md$/.exec(path)?.[1]);
      const { meta, body } = frontmatter(text, "worker");
      const data = header.parse(meta);
      const h = data.harness;
      workers.push(
        definition.parse({
          name,
          title: name,
          ...data["x-bb"],
          ...(data.description != null && { description: data.description }),
          role: data.workerRole ?? "custom",
          instructions: body,
          harness: {
            type: h?.type ?? defaults.type,
            model: h?.model ?? defaults.model,
            reasoningLevel:
              h?.reasoningLevel === undefined ? (defaults.reasoningLevel ?? null) : h.reasoningLevel || null,
          },
        }),
      );
    }
    if (workers.filter((w) => w.role === "foreman").length !== 1) invalid();
    const foreman = workers.find((w) => w.role === "foreman");
    if (!foreman || workers.length > factoryLimits.workers || automations.length > factoryLimits.automations) invalid();
    return {
      workers,
      automations: automations.map((a) => {
        const target = workers.find((w) => w.name === (a.worker ?? foreman.name));
        if (!target) invalid();
        return { ...a, worker: target.name };
      }),
    };
  } catch {
    return invalid();
  }
}
export function markdown(meta: object, body: string, kind: "worker" | "automation") {
  if (!schemas[kind](meta)) invalid();
  return "---\n" + stringify(meta) + "---\n" + body + "\n";
}
export function formatWorker(w: Definition) {
  return markdown(
    {
      description: w.description,
      workerRole: w.role,
      harness: w.harness,
      "x-bb": {
        title: w.title,
        mentions: w.mentions,
        icon: w.icon,
        color: w.color,
        previousRole: w.previousRole,
      },
    },
    w.instructions,
    "worker",
  );
}
export function exportFactory(workers: Definition[], automations: Files = {}): Files {
  if (Object.keys(automations).length > factoryLimits.automations) throw new TriggerError("factory_automation_limit");
  const foreman = workers.find((w) => w.role === "foreman");
  if (!foreman) invalid();
  const { type, model } = foreman.harness;
  const tree: Files = {
    ...automations,
    "factory.yaml": stringify({
      schemaVersion: "0.1",
      name: "Foundry",
      repositories: [],
      workerDefaults: { harness: { type, model } },
    }),
  };
  for (const w of workers) tree["workers/" + w.name + "/worker.md"] = formatWorker(w);
  if (!files.safeParse(tree).success) throw new TriggerError("factory_file_size");
  parseFactory(tree);
  return tree;
}
