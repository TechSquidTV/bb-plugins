import { external, providerFor, rankedSources, type EventType, type Source } from "../../core/sources";
import type { Webhook } from "../webhooks/health";
import { kinds, originNoun, withArticle } from "../webhooks/kinds";

export type IntegrationId = Webhook | "tasks";

// Provider identity comes from the source contract, independent of the icon or delivery method.
export function integrationFor(type: EventType) {
  return external(type) ? providerFor(type) : type === "bb.task.changed" ? "tasks" : undefined;
}

const definitions = {
  github: { type: "github.issue", summary: "Respond to issues and pull requests in selected repositories." },
  sentry: { type: "sentry.issue", summary: "Turn new and resolved issues into follow-up work." },
  tasks: { type: "bb.task.changed", summary: "Create tasks, start agents and follow changes in linked trackers." },
  custom: { type: "custom.webhook", summary: "Receive named events from your own services." },
} as const satisfies {
  [Id in IntegrationId]: {
    type: Id extends "tasks" ? "bb.task.changed" : Extract<Source, { webhook: { provider: Id } }>["type"];
    summary: string;
  };
};

export function isIntegration(id: string): id is IntegrationId {
  return Object.hasOwn(definitions, id);
}

export const builtIn = rankedSources.filter(({ type }) => !integrationFor(type));
export const integrations = Object.keys(definitions)
  .filter(isIntegration)
  .map((id) => {
    const { type, summary } = definitions[id];
    const sources = rankedSources.filter((source) => integrationFor(source.type) === id);
    const name =
      type === "bb.task.changed" ? "BB Tasks" : type === "custom.webhook" ? "Custom webhook" : kinds[type].title;
    const connect = type === "bb.task.changed" ? "Link a tracker" : "Connect " + withArticle(originNoun(type).one);
    const search = [name, summary, ...sources.map((source) => source.title)].join(" ").toLowerCase();
    return { id, type, name, summary, sources, connect, search };
  });
export type Integration = (typeof integrations)[number];
