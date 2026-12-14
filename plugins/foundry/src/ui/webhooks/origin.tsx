import { useId, useState } from "react";
import { sourceOf, providerFor } from "../../core/sources";
import { managementContract } from "../../management-contract";
import type { Hook } from "../../core/webhooks";
import { Button } from "bb-plugins-ui";
import { IconLabel } from "../shared/icon";
import { HealthBadge, healthState, useHealth, webhookLabel } from "./health";
import { Picker, type Choice } from "../shared/picker";
import type { Project } from "../data/queries";
import {
  idsOf,
  kinds,
  originNoun,
  savedLabel,
  sameResource,
  validId,
  withArticle,
  type Kind,
  type WebhookType,
} from "./kinds";
import { useResources } from "./resources";
import type { FormValues } from "../triggers/source";
import { ResourceFields } from "./resource-fields";
import { Dialog } from "bb-plugins-ui";
import { useWebhookSave, useWebhookWrites, useWebhookWriting } from "./webhook-writes";
import { EndpointSetup } from "./webhook-card";
import { SaveFailure, WebhookEditor } from "./webhook-editor";
import { useDiscard, useUnsaved, type Unsaved } from "./discard";
import { Problem } from "../shared/failure";
import { SentryConnect } from "./sentry-connect";
import "./webhooks.css";

/** One resource a webhook may deliver for this project and event type: the event's trusted origin. */
export type Origin = { hook: Hook; config: FormValues };

export function originsOf(hooks: readonly Hook[] | undefined, projectId: string, type: WebhookType): Origin[] {
  return (hooks ?? []).flatMap((hook) =>
    hook.settings.scopes
      .filter((scope) => scope.projectId === projectId && scope.type === type)
      .map((scope) => ({ hook, config: scope.config })),
  );
}

const unlisted = "unlisted";
function keyOf(kind: Kind, webhookId: string, config: FormValues) {
  return JSON.stringify([webhookId, ...kind.ids.map(({ name }) => config[name] ?? "")]);
}

/**
 * Chooses the resource and the webhook that delivers it in one step. A binding that no webhook
 * allows any more stays visible as an unlisted choice; it is never replaced silently.
 */
export function OriginPicker({
  type,
  projectId,
  origins,
  settled,
  webhookId,
  values,
  error,
  disabled,
  onPick,
  onConnect,
}: {
  type: WebhookType;
  projectId: string;
  origins: readonly Origin[];
  /** False while the webhook list is loading or refreshing, so a just-connected choice is not reported missing. */
  settled: boolean;
  webhookId: string | undefined;
  values: FormValues;
  error: string | undefined;
  disabled: boolean;
  onPick: (origin: Origin) => void;
  onConnect: () => void;
}) {
  const id = useId();
  const kind = kinds[type];
  const { one, many } = originNoun(type);
  const saved = useResources(projectId, type);
  const hasIds = kind.ids.some(({ name }) => (values[name] ?? "") !== "");
  const current = hasIds && webhookId ? keyOf(kind, webhookId, values) : "";
  const listed = origins.some(({ hook, config }) => keyOf(kind, hook.id, config) === current);
  const missing = hasIds && !listed && settled;
  const choices: Choice[] = origins.map(({ hook, config }) => {
    const name = savedLabel(saved.data?.items, kind, config);
    const ids = idsOf(kind, config);
    return {
      value: keyOf(kind, hook.id, config),
      label: name ?? ids,
      aliases: [ids, hook.settings.label],
      note: `${name ? ids + " " : ""}via ${hook.settings.label}${hook.enabled ? "" : " (disabled)"}`,
    };
  });
  if (missing)
    choices.push({
      value: unlisted,
      label: idsOf(kind, values),
      note: webhookId ? "No longer allowed by its webhook" : "Not connected to a webhook",
    });
  const pick = (value: string) => {
    const origin = origins.find(({ hook, config }) => keyOf(kind, hook.id, config) === value);
    if (origin) onPick(origin);
  };
  const empty = !origins.length && !missing;

  return (
    <div className="trg-wide trg-stack trg-origin">
      <div className="trg-webhook-field">
        <label htmlFor={`${id}-origin`}>{kind.resource}</label>
        {!empty && (
          <Picker
            id={`${id}-origin`}
            listLabel={`Connected ${many}`}
            choices={choices}
            value={listed ? current : missing ? unlisted : ""}
            onChange={pick}
            disabled={disabled}
            invalid={Boolean(error) || missing}
            describedBy={error || missing ? id + "-origin-error" : undefined}
            placeholder={`Choose a connected ${one}`}
          />
        )}
        {empty && (
          <p className="trg-muted" role={settled ? undefined : "status"}>
            {!projectId
              ? `Choose a BB project to see its connected ${many}.`
              : settled
                ? `No ${many} are connected to this project yet.`
                : `Loading connected ${many}…`}
          </p>
        )}
        {missing && !error && (
          <p id={id + "-origin-error"} className="trg-error" role="alert">
            {webhookId ? `Its webhook no longer allows this ${one}.` : `This ${one} is not connected to a webhook.`}{" "}
            Choose a connected {one}, or connect this one again.
          </p>
        )}
        {error && (
          <p role="alert" data-field-error tabIndex={-1} id={id + "-origin-error"} className="trg-error">
            {error}
          </p>
        )}
      </div>
      <div className="trg-actions">
        <Button data-connect-origin disabled={disabled || !projectId} onClick={onConnect}>
          <IconLabel name="Plus">{origins.length ? `Connect another ${one}` : `Connect ${withArticle(one)}`}</IconLabel>
        </Button>
      </div>
    </div>
  );
}

/** Gives one more resource to a webhook that already exists, so a second endpoint is not needed. */
function AddAccess({
  type,
  project,
  candidates,
  initial,
  unsaved,
  onDone,
  onCancel,
}: {
  type: WebhookType;
  project: Project;
  candidates: readonly Hook[];
  initial: FormValues;
  unsaved: Unsaved;
  onDone: (webhookId: string, config: FormValues) => void;
  onCancel: () => void;
}) {
  const { save, busy } = useWebhookSave();
  const id = useId();
  const kind = kinds[type];
  const { one } = originNoun(type);
  const [hookId, setHookId] = useState(candidates.length === 1 ? (candidates[0]?.id ?? "") : "");
  const [config, setConfig] = useState<FormValues>(() =>
    Object.fromEntries(kind.ids.map(({ name }) => [name, initial[name] ?? ""])),
  );
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState<Error>();
  const [pristine] = useState(config);
  useUnsaved(unsaved, () => !busy && JSON.stringify(config) !== JSON.stringify(pristine));
  const hook = candidates.find((candidate) => candidate.id === hookId);
  const allowed = hook?.settings.scopes.some(
    (scope) =>
      scope.projectId === project.id &&
      scope.type === type &&
      sameResource({ label: "", config: scope.config }, kind, config),
  );
  // Changing access ends a key rotation overlap early, so that stays a deliberate step in Catalog → Integrations.
  const [now] = useState(() => Date.now());
  const rotating = Boolean(hook?.overlapUntil && Date.parse(hook.overlapUntil) > now);

  function add() {
    setFailure(undefined);
    if (!hook) {
      setProblem("Choose a webhook.");
      return;
    }
    if (allowed) {
      onDone(hook.id, config);
      return;
    }
    const parsed = managementContract["webhooks.save"].input.safeParse({
      target: { id: hook.id, generation: hook.generation },
      settings: { ...hook.settings, scopes: [...hook.settings.scopes, { projectId: project.id, type, config }] },
    });
    if (!parsed.success) {
      setInvalid(
        new Set(kind.ids.filter(({ name }) => !validId(type, name, config[name] ?? "")).map(({ name }) => name)),
      );
      setProblem(`Check the ${one} IDs.`);
      return;
    }
    setProblem("");
    save(parsed.data, {
      onSuccess: (saved) => onDone(saved.id, config),
      // Never retried on its own: the webhook may have changed, so its refreshed state is shown for a new decision.
      onError: setFailure,
    });
  }

  return (
    <fieldset className="trg-hook-editor trg-stack" disabled={busy}>
      <label htmlFor={`${id}-hook`}>Webhook</label>
      <select
        id={`${id}-hook`}
        value={hookId}
        onChange={(event) => {
          setHookId(event.target.value);
          setProblem("");
          setFailure(undefined);
        }}
      >
        <option value="">Choose a webhook</option>
        {candidates.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>
            {webhookLabel(candidate)}
          </option>
        ))}
      </select>
      <ResourceFields
        type={type}
        projectId={project.id}
        values={config}
        invalid={invalid}
        disabled={busy}
        onChange={(next) => {
          setConfig(next);
          setProblem("");
          setFailure(undefined);
        }}
      />
      {hook && (
        <dl className="trg-facts">
          <dt>Webhook</dt>
          <dd>{webhookLabel(hook)}</dd>
          <dt>BB project</dt>
          <dd>{project.name}</dd>
          <dt>Events</dt>
          <dd>{sourceOf(type).title}</dd>
          <dt>{kind.resource}</dt>
          <dd>{idsOf(kind, config) || "Not entered"}</dd>
        </dl>
      )}
      {hook && !allowed && !rotating && (
        <p className="trg-muted">
          {hook.enabled
            ? `This webhook is enabled, so it accepts this ${one} as soon as you add access, whether or not you save the trigger.`
            : `This webhook is disabled. It accepts this ${one} once you enable it.`}
        </p>
      )}
      {allowed && <p className="trg-muted">This webhook already allows this {one}. Nothing changes on the webhook.</p>}
      {rotating && !allowed && (
        <p role="alert">
          This webhook is accepting its previous key during a rotation. Adding access would end that early. Finish the
          rotation, or add the {one} in Catalog → Integrations.
        </p>
      )}
      {problem && <Problem message={problem} />}
      {failure && (
        <SaveFailure
          error={failure}
          fallback="Access was not added. The webhook may have changed. Review it below and confirm again."
        />
      )}
      <div className="trg-actions">
        <Button tone="primary" disabled={!hook || (rotating && !allowed)} onClick={add}>
          {allowed ? `Use this ${one}` : "Add access"}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </fieldset>
  );
}

/** After saving: reception is off until asked for, then where to send deliveries. */
function Finish({ hook, existing, onClose }: { hook: Hook | undefined; existing: boolean; onClose: () => void }) {
  const { enable } = useWebhookWrites();
  if (!hook)
    return (
      <p role="status" className="trg-muted">
        Loading the saved webhook…
      </p>
    );
  return (
    <div className="trg-stack">
      <p>
        <strong>{hook.settings.label}</strong> is saved and chosen for this draft.
      </p>
      <div className="trg-actions">
        {hook.enabled && <HealthBadge state={healthState(hook.health)} />}
        <span>{hook.enabled ? "Reception enabled" : "Reception disabled. Deliveries will be refused."}</span>
        {!hook.enabled && (
          <Button
            tone="primary"
            disabled={enable.isPending}
            onClick={() => enable.mutate({ id: hook.id, generation: hook.generation, enabled: true })}
          >
            {enable.isPending ? "Enabling…" : "Enable reception"}
          </Button>
        )}
      </div>
      {enable.error && (
        <SaveFailure
          error={enable.error}
          fallback="Could not enable reception. The webhook may have changed. Check it in Catalog → Integrations."
        />
      )}
      {existing ? (
        <p className="trg-muted">
          This webhook keeps its credential and address. If its sender does not cover this resource yet, add the same
          address and credential there.
        </p>
      ) : (
        <p className="trg-muted">
          The credential cannot be shown again. Paste it into the sender, or store it safely, before copying the address
          below, because copying replaces what is on your clipboard. If you no longer have it, rotate it in Catalog →
          Integrations.
        </p>
      )}
      <EndpointSetup hook={hook} />
      <p className="trg-muted">
        A first delivery shows under Recent deliveries in Catalog → Integrations. It proves the credential, not that a
        trigger matched.
      </p>
      <div className="trg-actions">
        <Button tone={hook.enabled ? "primary" : undefined} onClick={onClose}>
          {hook.enabled ? "Done" : "Finish later"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Connects exactly one resource of this project and event type, through a new webhook or one that
 * exists. It lives outside the trigger form, saves on its own and stays saved when the draft is cancelled.
 */
export function ConnectDialog({
  type,
  project,
  projects,
  initial,
  onBind,
  onClose,
}: {
  type: WebhookType;
  project: Project;
  projects: Project[];
  initial: FormValues;
  /** The draft takes the saved binding at once; the dialog stays open for the setup step. */
  onBind: (webhookId: string, config: FormValues) => void;
  onClose: () => void;
}) {
  const description = useId();
  const busy = useWebhookWriting();
  const [saved, setSaved] = useState("");
  const hooks = useHealth();
  const kind = kinds[type];
  const { one } = originNoun(type);
  const candidates = (hooks.data ?? []).filter((hook) => hook.settings.provider === providerFor(type));
  const [existing, setExisting] = useState(false);
  // Until something is saved, closing would lose the setup entered so far.
  const discard = useDiscard(onClose);
  const done = (webhookId?: string, config?: FormValues) => {
    if (!webhookId || !config) {
      onClose();
      return;
    }
    onBind(webhookId, config);
    setSaved(webhookId);
  };
  return (
    <Dialog
      className="trg-connect"
      title={
        saved ? `Finish in ${kind.title === "Custom" ? "your sender" : kind.title}` : `Connect ${withArticle(one)}`
      }
      describedBy={saved || type === "sentry.issue" ? undefined : description}
      busy={busy}
      // Connecting the first resource replaces the button that opened the dialog, so fall back to its successor.
      fallbackFocus="[data-connect-origin]"
      onClose={saved ? onClose : discard.leave}
    >
      {type === "sentry.issue" && !saved ? (
        // The Sentry CLI configures the sender and enables reception, so there is no finishing step.
        <SentryConnect
          project={project}
          onConnected={(webhookId, config) => {
            onBind(webhookId, config);
            onClose();
          }}
          onCancel={onClose}
        />
      ) : saved ? (
        <Finish hook={hooks.data?.find((hook) => hook.id === saved)} existing={existing} onClose={onClose} />
      ) : (
        <>
          <p id={description} className="trg-muted">
            {type === "custom.webhook" ? "Accepts one named event" : `Lets one ${one} deliver events`} for{" "}
            {project.name}. The webhook is saved separately from the trigger, so it stays if you cancel the draft.
          </p>
          {candidates.length > 0 && (
            <div className="trg-segmented" role="group" aria-label="Webhook to use">
              <Button tone="ghost" aria-pressed={!existing} disabled={busy} onClick={() => setExisting(false)}>
                New webhook
              </Button>
              <Button tone="ghost" aria-pressed={existing} disabled={busy} onClick={() => setExisting(true)}>
                Existing webhook
              </Button>
            </div>
          )}
          {existing && candidates.length > 0 ? (
            <AddAccess
              type={type}
              project={project}
              candidates={candidates}
              initial={initial}
              unsaved={discard.unsaved}
              onDone={done}
              onCancel={discard.leave}
            />
          ) : (
            <WebhookEditor
              single
              type={type}
              projects={projects}
              projectId={project.id}
              initial={initial}
              unsaved={discard.unsaved}
              close={done}
            />
          )}
          {discard.confirm}
        </>
      )}
    </Dialog>
  );
}
