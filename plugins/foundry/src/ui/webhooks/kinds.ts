import type { z } from "zod";
import type { managementContract } from "../../management-contract";
import { sourceOf } from "../../core/sources";
import type { FormValues } from "../triggers/source";

export type WebhookType = z.infer<(typeof managementContract)["resources.list"]["input"]>["type"];
export type Resource = z.infer<(typeof managementContract)["resources.list"]["output"]>["items"][number];
export type Field = {
  name: string;
  label: string;
  hint: string;
  error: string;
  inputMode: "numeric" | "text";
  extract: (text: string) => string | undefined;
};
export type Kind = {
  title: string;
  legend: string;
  resource: string;
  noun: string;
  plural: string;
  ids: Field[];
  optional: Field[];
  actions: Record<string, string>;
  /** Where to find IDs. Shown collapsed. */
  help: string[];
};

/** Reads one ID from a pasted link. Plain text pastes normally; nothing else from the clipboard is kept. */
function matcher(pattern: RegExp) {
  return (text: string) => pattern.exec(text.trim())?.[1];
}

const uuid = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;
const githubKind: Kind = {
  title: "GitHub",
  legend: "GitHub issue filters",
  resource: "Repository",
  noun: "repository",
  plural: "repositories",
  ids: [
    {
      name: "repositoryId",
      label: "Repository ID",
      inputMode: "numeric",
      hint: "Numeric ID, or paste an api.github.com/repositories link.",
      error: "Enter a numeric GitHub repository ID.",
      extract: matcher(/^https:\/\/api\.github\.com\/repositories\/([1-9]\d{0,31})(?:[/?#]|$)/),
    },
  ],
  optional: [
    {
      name: "authorId",
      label: "Issue author ID",
      inputMode: "numeric",
      hint: "Numeric user ID, or paste an avatar or api.github.com/user link.",
      error: "Enter a numeric GitHub user ID or remove this condition.",
      extract: matcher(
        /^https:\/\/(?:avatars\.githubusercontent\.com\/u|api\.github\.com\/user)\/([1-9]\d{0,31})(?:[/?#]|$)/,
      ),
    },
  ],
  actions: { opened: "Issue opened", triaged: "Issue triaged (open with bug and triaged labels)" },
  help: [
    "Foundry does not contact GitHub. Suggestions come from repositories saved in Catalog → Integrations, used by triggers in this project or named by the project’s git remote.",
    "Find a repository ID with gh api repos/OWNER/REPO --jq .id.",
    "Find a user ID with gh api users/LOGIN --jq .id. An empty author matches anyone.",
  ],
};
export const kinds: Record<WebhookType, Kind> = {
  "custom.webhook": {
    title: "Custom",
    legend: "Custom event filters",
    resource: "Event",
    noun: "event",
    plural: "events",
    ids: [
      {
        name: "eventName",
        label: "Event name",
        hint: "Exact name from the JSON body, such as deployment.finished.",
        error: "Enter a valid event name.",
        inputMode: "text",
        extract: () => undefined,
      },
    ],
    optional: [],
    actions: {},
    help: [],
  },
  "github.issue": githubKind,
  "github.pull_request": {
    ...githubKind,
    legend: "GitHub pull request filters",
    optional: githubKind.optional.map((field) => ({ ...field, label: "Pull request author ID" })),
    actions: { opened: "Pull request opened", closed: "Closed without merging", merged: "Merged" },
  },
  "sentry.issue": {
    title: "Sentry",
    legend: "Sentry issue filters",
    resource: "Sentry project",
    noun: "project",
    plural: "projects",
    ids: [
      {
        name: "installationId",
        label: "Installation UUID",
        inputMode: "text",
        hint: "Set by Connect a Sentry project.",
        error: "Enter the integration installation UUID.",
        extract: (text) => matcher(uuid)(text)?.toLowerCase(),
      },
      {
        name: "sentryProjectId",
        label: "Sentry project ID",
        inputMode: "numeric",
        hint: "Set by Connect a Sentry project.",
        error: "Enter a numeric Sentry project ID.",
        extract: matcher(/^https:\/\/[^\s]*[?&]project=(\d{1,32})(?:[&#]|$)/),
      },
    ],
    optional: [],
    actions: { created: "Issue created", resolved: "Issue resolved" },
    help: [],
  },
};

/** Checks one ID with the same schema the server applies to trigger config. */
export function validId(type: WebhookType, name: string, value: string) {
  const shape = sourceOf(type).config.shape as Record<string, z.ZodType>;
  return shape[name]?.safeParse(value).success ?? false;
}

export function idsOf(kind: Kind, config: FormValues) {
  if (kind === kinds["sentry.issue"]) {
    const { sentryProjectId, installationId } = config;
    return [sentryProjectId && "Project " + sentryProjectId, installationId && "installation " + installationId]
      .filter(Boolean)
      .join(", ");
  }
  return kind.ids.map(({ name }) => config[name]).join(", ");
}

/** "a repository", "an event". */
export function withArticle(noun: string) {
  return `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
}

/** How the form names the resource. "Project" alone would read as the BB project. */
export function originNoun(type: WebhookType) {
  return type === "sentry.issue"
    ? { one: "Sentry project", many: "Sentry projects" }
    : { one: kinds[type].noun, many: kinds[type].plural };
}

export function sameResource(resource: Resource, kind: Kind, values: FormValues) {
  return kind.ids.every(
    ({ name }) => resource.config[name] !== undefined && resource.config[name] === (values[name] ?? ""),
  );
}

/** Only explicit names are display labels. Trigger-derived suggestions are not user choices. */
export function savedLabel(items: readonly Resource[] | undefined, kind: Kind, config: FormValues) {
  return items?.find((item) => item.id && sameResource(item, kind, config))?.label;
}
