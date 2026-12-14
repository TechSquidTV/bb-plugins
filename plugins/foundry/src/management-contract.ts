import type { PluginRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { templatePin } from "./core/catalog";
import { decision } from "./core/match";
import { displayName, revision, triggerName, triggerSchema, webhookId } from "./core/model";
import { outputValues } from "./core/outputs";
import { presetSchema } from "./core/preset";
import { savedResource } from "./core/resources";
import { sentryConnectInput, sentrySetupResult, sentrySlug } from "./core/sentry";
import { cursor, id, projectScope, repositoryName, timestamp } from "./core/schema";
import { eventType, externalType } from "./core/sources";
import { taskChoice, taskPlan, taskReceipt, tracker } from "./core/tasks";
import { generatedTask } from "./core/template";
import {
  activityItem,
  activityView,
  evidence,
  feedCounts,
  feedFilter,
  feedItem,
  grantPreview,
  maxPageItems,
  page,
  retainedEvent,
  subscription,
  summary,
  triggerStatus,
} from "./core/views";
import {
  gatewayOrigin,
  standardSecret,
  webhookSecret,
  webhookSettings,
  webhookSummary,
  webhookTarget,
} from "./core/webhooks";

const trigger = projectScope.extend({ triggerId: id });
const expected = trigger.extend({ revision });
const config = z.record(z.string(), z.string());
const paging = { limit: z.int().min(1).max(maxPageItems), cursor: cursor.optional() };
const paused = z.strictObject({ paused: z.boolean() });
const grant = expected.extend({ pluginId: id });
const none = z.strictObject({});

/** Act on one retained firing. Every task action needs explicit confirmation. */
const taskOperation = projectScope.extend({ triggerId: id, revision, eventId: id, confirm: z.literal(true) });
export type TaskOperation = z.infer<typeof taskOperation>;
const resourceScope = projectScope.extend({ type: externalType });

/**
 * Every method the Foundry panel and settings call. Client callers only: the server refuses plugin
 * callers. Other plugins read through the reader contract.
 */
import { factoryContract } from "./factory/contract";
export const managementContract = {
  ...factoryContract,
  "manage.nextRuns": {
    input: z.strictObject({ cron: z.string().max(120), timeZone: z.string().max(80) }),
    output: z.array(timestamp).length(5),
  },
  "manage.status": { input: none, output: paused },
  "manage.pause": { input: paused, output: paused },
  "manage.list": {
    input: z.strictObject({
      projectId: id.nullable(),
      ...paging,
      search: z.string().max(64),
      status: triggerStatus,
      type: eventType.optional(),
    }),
    output: page(summary).extend({ paused: z.boolean(), projectEmpty: z.boolean() }),
  },
  "manage.detail": {
    input: trigger,
    output: z
      .strictObject({
        trigger: triggerSchema,
        plan: taskPlan.nullable().optional(),
        template: templatePin.nullable(),
        subscriptions: z.array(subscription),
        canDiscard: z.boolean(),
        paused: z.boolean(),
        nextRuns: z.array(timestamp).nullable(),
      })
      .nullable(),
  },
  "manage.create": {
    input: projectScope.extend({
      webhookId: webhookId.optional(),
      plan: taskPlan.nullable().optional(),
      name: triggerName,
      displayName: displayName.optional(),
      type: eventType,
      config,
      template: templatePin.optional(),
    }),
    output: triggerSchema,
  },
  "manage.edit": {
    input: expected.extend({
      webhookId: webhookId.optional(),
      plan: taskPlan.nullable().optional(),
      config,
      seenGrants: z.array(id),
    }),
    output: triggerSchema,
  },
  "manage.activation": {
    input: expected.extend({
      confirmAutomatic: z.literal(true).optional(),
      confirmAgent: z.literal(true).optional(),
      enabled: z.boolean(),
    }),
    output: triggerSchema,
  },
  "manage.archive": { input: expected.extend({ archived: z.boolean() }), output: triggerSchema },
  "manage.discard": { input: expected, output: z.strictObject({ discarded: id }) },
  "manage.test": {
    input: expected.extend({ eventId: id.optional() }),
    output: decision.extend({
      revision,
      outputs: outputValues,
      generated: generatedTask.optional(),
      generationError: z.literal("empty_title").optional(),
      affectedSubscriptions: z.array(subscription),
    }),
  },
  "manage.events": { input: trigger.extend(paging), output: page(retainedEvent) },
  "manage.activity": { input: trigger.extend({ ...paging, view: activityView }), output: page(activityItem) },
  "manage.inspect": { input: trigger.extend({ eventId: id }), output: evidence },
  "manage.previewGrant": { input: grant, output: grantPreview },
  "manage.grant": { input: grant, output: subscription },
  "manage.revoke": {
    input: trigger.extend({ subscriptionId: id }),
    output: z.strictObject({ subscriptionId: id }),
  },

  "feed.list": {
    input: feedFilter.extend(paging),
    output: page(feedItem).extend({ ...paused.shape, ...feedCounts.shape }),
  },
  "feed.pending": { input: z.strictObject({ projectId: id.nullable() }), output: feedCounts.pick({ pending: true }) },

  "webhooks.list": { input: none, output: z.array(webhookSummary) },
  "webhooks.save": {
    input: z
      .strictObject({
        target: webhookTarget.optional(),
        settings: webhookSettings,
        secret: webhookSecret.optional(),
        overlap: z.literal(true).optional(),
      })
      .refine(({ secret, settings, target, overlap }) => {
        if (overlap && (!target || !secret || settings.custom?.auth === "bearer")) return false;
        if (!secret) return true;
        if (settings.custom?.auth === "standard") return standardSecret.safeParse(secret).success;
        if (settings.custom?.auth === "bearer") return /^[a-zA-Z0-9._~+/-]+=*$/.test(secret);
        return true;
      }),
    output: webhookTarget,
  },
  "webhooks.enable": { input: webhookTarget.extend({ enabled: z.boolean() }), output: webhookTarget },
  "webhooks.remove": { input: webhookTarget, output: z.boolean() },

  /** Project-scoped hints from local BB project metadata. A suggestion only: it carries no provider IDs and grants nothing. */
  "discovery.get": {
    input: projectScope,
    output: z.strictObject({ githubRepository: repositoryName.nullable() }),
  },

  /** Runs the Sentry CLI on the BB host. Lists only slugs, names and numeric project IDs. */
  "sentry.organizations": {
    input: none,
    output: z.strictObject({
      gatewayOrigin: gatewayOrigin.nullable(),
      organizations: z.array(z.strictObject({ slug: sentrySlug, name: z.string() })),
    }),
  },
  "sentry.projects": {
    input: z.strictObject({ organization: sentrySlug }),
    output: z.strictObject({
      projects: z.array(z.strictObject({ id: z.string(), slug: sentrySlug, name: z.string() })),
    }),
  },
  /** Creates or reuses the organization's internal integration and enables its webhook. Never returns the secret. */
  "sentry.connect": { input: sentryConnectInput, output: sentrySetupResult },

  "resources.list": {
    input: resourceScope,
    output: z.strictObject({ items: z.array(savedResource.extend({ id: id.optional() })) }),
  },
  "resources.save": { input: resourceScope.extend(savedResource.shape), output: z.strictObject({ id }) },
  "resources.remove": {
    input: projectScope.extend({ id }),
    output: z.strictObject({ removed: z.boolean() }),
  },

  "tasks.projects": { input: projectScope, output: z.array(tracker) },
  "tasks.search": {
    input: projectScope.extend({ trackerId: id, search: z.string().max(128), cursor: cursor.optional() }),
    output: z.strictObject({ items: z.array(taskChoice), nextCursor: z.string().nullable() }),
  },
  "tasks.create": {
    input: taskOperation.extend({
      override: generatedTask.extend({ title: generatedTask.shape.title.regex(/^[^\r\n]+$/) }).optional(),
    }),
    output: taskReceipt,
  },
  "tasks.dismiss": { input: taskOperation, output: taskReceipt },
  "tasks.presets": { input: none, output: z.array(presetSchema) },
  "tasks.dispatch": { input: taskOperation.extend({ presetId: id, fingerprint: id }), output: taskReceipt },
} satisfies PluginRpcContract;

type Management = typeof managementContract;
export type ManagementInput<M extends keyof Management> = z.infer<Management[M]["input"]>;
export type ManagementOutput<M extends keyof Management> = z.infer<Management[M]["output"]>;
