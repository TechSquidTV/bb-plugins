import { z } from "zod";
import {
  sourceOf,
  rankedSources,
  type ConfigField,
  type ConfigValues,
  type EventType,
  type SourceIcon as Icons,
} from "../../core/sources";
import { Icon } from "../bb";

export type FormValues = Record<string, string>;

const icons: Record<Icons, string> = {
  webhook: "foundry/webhook",
  bb: "foundry/bb",
  sentry: "foundry/sentry",
  github: "GithubLogo",
  clock: "Clock",
};

export function SourceIcon({ type }: { type: EventType }) {
  return <Icon aria-hidden name={icons[sourceOf(type).icon]} className="trg-source-icon" />;
}

export function fieldsOf(type: EventType): [string, ConfigField][] {
  return Object.entries(sourceOf(type).fields);
}

/** A one-line summary of a definition's conditions, such as "Sentry issue (Action is created)". */
export function conditionText({ type, config }: { type: EventType; config: ConfigValues }): string {
  const set = fieldsOf(type)
    .filter(([name]) => config[name] !== undefined)
    .map(([name, { label }]) => `${label} is ${String(config[name])}`);
  const { title } = sourceOf(type);
  return set.length ? `${title} (${set.join(", ")})` : title;
}

/** Event data as label and value rows, for evidence and retained event lists. */
export function dataRows(type: EventType, data: ConfigValues): [string, string][] {
  const labels = new Map(fieldsOf(type).map(([name, { label }]) => [name, label]));
  return Object.entries(data).map(([name, value]) => [labels.get(name) ?? name, String(value)]);
}

/** Allowed values for an enum field, or null for free text. */
export function fieldOptions(type: EventType, name: string): readonly string[] | null {
  const schema = (sourceOf(type).config.shape as Record<string, z.ZodType>)[name];
  const inner = schema instanceof z.ZodOptional ? schema.unwrap() : schema;
  return inner instanceof z.ZodEnum ? inner.options.map(String) : null;
}

export function optionLabel(value: string) {
  const labels: Record<string, string> = { root: "Top-level", child: "Child", status: "Status changed", todo: "To do" };
  return labels[value] ?? value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ");
}

/** List filters include every event, even when a connection has since been disabled. */
export function SourceFilter({
  value,
  onChange,
}: {
  value: EventType | undefined;
  onChange: (type: EventType | undefined) => void;
}) {
  return (
    <select
      aria-label="Source"
      value={value ?? ""}
      onChange={(event) => onChange(rankedSources.find((source) => source.type === event.target.value)?.type)}
    >
      <option value="">All sources</option>
      {rankedSources.map(({ type, title }) => (
        <option key={type} value={type}>
          {title}
        </option>
      ))}
    </select>
  );
}
