import type { Unmapped } from "./webhooks";
import { z } from "zod";
import { references, sourceShape, type OutputValue, type OutputValues } from "./outputs";
import { withoutControls } from "./schema";
import { eventType, sourceOf, type ConfigField, type EventType } from "./sources";

export const variableTokenPattern = /\{\{([a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)*)\}\}/g;
export const variableToken = (key: string) => "{{" + key + "}}";
const group = z.enum(["outputs", "event", "trigger", "formatted"]);
export const groups = {
  outputs: "Event outputs",
  event: "Event context",
  trigger: "Trigger",
  formatted: "Formatted values",
} satisfies Record<z.infer<typeof group>, string>;
const base = z.strictObject({ key: z.string(), label: z.string(), group });
const scalar = z.enum(["String", "Number", "Boolean", "DateTime"]);
const outputDescriptor = z.discriminatedUnion("type", [
  base.extend({ type: scalar }),
  base.extend({ type: z.literal("Enum"), choices: z.array(z.string()) }),
  base.extend({ type: z.literal("Object"), semantic: z.string(), display: z.string(), prefix: z.string() }),
  base.extend({ type: z.literal("List"), items: scalar }),
]);
export type TemplateVariable = z.infer<typeof outputDescriptor>;

function scalarType(schema: z.core.$ZodType): z.infer<typeof scalar> {
  if (schema instanceof z.ZodISODateTime) return "DateTime";
  if (schema instanceof z.ZodString) return "String";
  if (schema instanceof z.ZodNumber) return "Number";
  if (schema instanceof z.ZodBoolean) return "Boolean";
  throw new Error("unsupported_output_type");
}

function descriptors(type: EventType) {
  const result: TemplateVariable[] = [];
  const shapes = sourceShape(type);
  function visit(shape: z.ZodRawShape, group: TemplateVariable["group"], prefix: string) {
    for (const [name, schema] of Object.entries(shape)) {
      if (!(schema instanceof z.ZodType) || !schema.description) throw new Error("unlabelled_output");
      const field = { key: prefix + name, group, label: schema.description };
      if (schema instanceof z.ZodObject) {
        const reference = references.get(schema);
        if (!reference) throw new Error("missing_reference");
        result.push({ ...field, type: "Object", ...reference });
        visit(schema.shape, group, field.key + ".");
      } else if (schema instanceof z.ZodEnum) {
        result.push({ ...field, type: "Enum", choices: schema.options.map(String) });
      } else if (schema instanceof z.ZodArray) {
        result.push({ ...field, type: "List", items: scalarType(schema.element) });
      } else result.push({ ...field, type: scalarType(schema) });
    }
  }
  for (const key of group.options) visit(shapes[key], key, key === "outputs" ? "" : key + ".");
  return result;
}

const cache = new Map<EventType, TemplateVariable[]>();
export function templateVariables(type: EventType, unmapped?: Unmapped): readonly TemplateVariable[] {
  const variables = cache.get(type) ?? descriptors(type);
  if (!cache.has(type)) cache.set(type, variables);
  if (type === "custom.webhook" && unmapped?.length)
    return variables.filter(({ key }) => !unmapped.some((field) => field === key));
  return variables;
}

function clean(value: string | number | boolean) {
  return withoutControls(String(value)).trim();
}

/** Follow only paths from the declared schema. No expression evaluation or payload discovery. */
export function outputText(outputs: OutputValues) {
  const fields = new Map<string, string>();
  function visit(value: OutputValue, path: string) {
    if (typeof value !== "object") fields.set(path, clean(value));
    else if (Array.isArray(value)) fields.set(path, value.map(clean).join(", "));
    else for (const [key, child] of Object.entries<OutputValue>(value)) visit(child, path ? path + "." + key : key);
  }
  const { type, ...values } = outputs;
  visit(values, "");
  for (const variable of [...templateVariables(type)].reverse()) {
    if (variable.type !== "Object") continue;
    const display = fields.get(variable.key + "." + variable.display);
    if (display === undefined) throw new Error("invalid_output_display");
    fields.set(variable.key, variable.prefix + display);
  }
  return fields;
}

/** What describe returns for one source: its condition fields, outputs and a sample. */
export const sourceDescription = z.strictObject({
  type: eventType,
  title: z.string(),
  icon: z.string(),
  delivery: z.string(),
  subject: z.string(),
  schemaVersion: z.literal(1),
  fields: z.array(z.strictObject({ name: z.string(), label: z.string(), hint: z.string(), required: z.boolean() })),
  outputs: z.array(outputDescriptor),
  operators: z.array(z.literal("=")),
  sample: z.record(z.string(), z.union([z.string(), z.number()])),
});
export type SourceDescription = z.infer<typeof sourceDescription>;

export function describeSource(type: EventType): SourceDescription {
  const { title, icon, delivery, subject, config, fields, sample } = sourceOf(type);
  return {
    type,
    title,
    icon,
    delivery,
    subject,
    schemaVersion: 1 as const,
    fields: Object.entries(fields as Record<string, ConfigField>).map(([name, field]) => ({
      name,
      ...field,
      required: !(config.shape as Record<string, z.ZodType>)[name]?.safeParse(undefined).success,
    })),
    outputs: [...templateVariables(type)],
    operators: ["="],
    sample,
  };
}
