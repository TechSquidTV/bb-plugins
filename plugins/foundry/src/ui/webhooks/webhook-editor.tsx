import { useRef, useState } from "react";
import { providerFor } from "../../core/sources";
import { managementContract } from "../../management-contract";
import { permits, type CustomMapping, type Hook, type Scope } from "../../core/webhooks";
import type { Project } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { useCopy } from "../shared/copy";
import { Confirm } from "../shared/dialog";
import { Failure, isConflict, Problem } from "../shared/failure";
import { useDiscard, useUnsaved, type Unsaved } from "./discard";
import { CredentialField } from "./credential-field";
import { CustomMappingFields, type MappingPaths } from "./custom-mapping-fields";
import { idsOf, kinds, validId, type WebhookType } from "./kinds";
import { ResourceFields } from "./resource-fields";
import { scopeRow, ScopeRows, type ScopeRow } from "./scope-rows";
import { useWebhookSave } from "./webhook-writes";
import "./webhooks.css";

type EditorProps = {
  hook?: Hook;
  type: WebhookType;
  projects: Project[];
  projectId: string;
  initial?: Record<string, string>;
  /** Create access to exactly one resource of this project and event type, as a trigger form needs. */
  single?: boolean;
  /** The unsaved check of an enclosing dialog, so closing the dialog asks before discarding this form. */
  unsaved?: Unsaved;
  close: (id?: string, config?: Record<string, string>) => void;
};

/** A failed webhook save. A changed webhook is named as such; the shared conflict text is about triggers. */
export function SaveFailure({ error, fallback }: { error: Error; fallback: string }) {
  return isConflict(error) ? (
    <Problem message="This webhook changed elsewhere. Review its current settings, then save again." />
  ) : (
    <Failure error={error} fallback={fallback} />
  );
}

export function WebhookEditor({
  hook,
  type,
  projects,
  projectId,
  initial,
  single = false,
  unsaved,
  close,
}: EditorProps) {
  const { save: write, busy } = useWebhookSave();
  const kind = kinds[type];
  const [label, setLabel] = useState(hook?.settings.label ?? "");
  const [rows, setRows] = useState<ScopeRow[]>(() =>
    (
      hook?.settings.scopes ?? [
        { projectId, type, config: Object.fromEntries(kind.ids.map(({ name }) => [name, initial?.[name] ?? ""])) },
      ]
    ).map(scopeRow),
  );
  const [auth, setAuth] = useState<CustomMapping["auth"]>(hook?.settings.custom?.auth ?? "standard");
  const [paths, setPaths] = useState<MappingPaths>(() => ({
    eventName: hook?.settings.custom?.eventName ?? "type",
    deliveryId: hook?.settings.custom?.deliveryId ?? "id",
    status: hook?.settings.custom?.status ?? "",
    resource: hook?.settings.custom?.resource ?? "",
    value: hook?.settings.custom?.value ?? "",
  }));
  const mapping = {
    auth,
    ...Object.fromEntries(
      Object.entries(paths).filter(([field, value]) => value && (field !== "deliveryId" || auth !== "standard")),
    ),
  };
  const [overlap, setOverlap] = useState(false);
  const copier = useCopy();
  const setCopyStatus = copier.setStatus;
  const key = useRef<HTMLInputElement>(null);
  // A generated secret that was never copied is lost on save, so the first Save asks before going on.
  const uncopied = useRef("");
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState<Error>();
  // Whether the failed save sent a secret, which the field no longer holds.
  const [cleared, setCleared] = useState(false);
  const entered = JSON.stringify([label, rows.map(({ key: _key, ...row }) => row), auth, paths, overlap]);
  const [pristine] = useState(entered);
  const discard = useDiscard(() => close(), unsaved);
  useUnsaved(discard.unsaved, () => !busy && (entered !== pristine || Boolean(key.current?.value)));
  // Access this save takes away. Its triggers are disabled, so the save asks first.
  const [removing, setRemoving] = useState<Scope[]>();
  // Invalid ID field names per row key.
  const [invalid, setInvalid] = useState<ReadonlyMap<number, ReadonlySet<string>>>(new Map());
  const none: ReadonlySet<string> = new Set();
  function save(confirmed = false) {
    setFailure(undefined);
    const secret = key.current?.value;
    if (secret && secret === uncopied.current) {
      uncopied.current = "";
      setProblem(
        "This generated secret has not been copied and cannot be shown after saving. Copy it, then save again. Save again without copying only if you will rotate it later.",
      );
      return;
    }
    const dropped = (hook?.settings.scopes ?? []).filter(
      (scope) => !rows.some((row) => permits(scope, row.projectId, row.type, row.config)),
    );
    if (dropped.length && !confirmed) {
      setProblem("");
      setRemoving(dropped);
      return;
    }
    setCopyStatus("");
    if (key.current) key.current.value = "";
    const parsed = managementContract["webhooks.save"].input.safeParse({
      ...(hook && { target: { id: hook.id, generation: hook.generation } }),
      settings: {
        provider: providerFor(type),
        label,
        ...(type === "custom.webhook" && {
          custom: mapping,
        }),
        scopes: rows.map(({ key: _key, ...row }) => row),
      },
      ...(secret && { secret }),
      ...(overlap && { overlap: true }),
    });
    if (!parsed.success || (!hook && !secret)) {
      setInvalid(
        new Map(
          rows.map((row) => [
            row.key,
            new Set(
              kind.ids.filter(({ name }) => !validId(row.type, name, row.config[name] ?? "")).map(({ name }) => name),
            ),
          ]),
        ),
      );
      setProblem(
        "Check the name, credential, field paths and distinct project/resource pairs. Re-enter the secret before saving.",
      );
      return;
    }
    setProblem("");
    write(parsed.data, {
      onSuccess: (result) => close(result.id, parsed.data.settings.scopes[0]?.config),
      onError: (error) => {
        setCleared(Boolean(secret));
        setFailure(error);
      },
    });
  }
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? id;
  const lost = new Set(removing?.map((scope) => scope.projectId));
  const affected = hook?.triggers.filter((trigger) => !trigger.archived && lost.has(trigger.projectId)) ?? [];
  return (
    <>
      <fieldset
        className="trg-hook-editor trg-wide trg-stack"
        disabled={busy}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
        }}
      >
        <legend>
          {hook ? "Edit" : "New"} {kind.title} webhook
        </legend>
        <label>
          Webhook name
          <input value={label} maxLength={64} onChange={(e) => setLabel(e.target.value)} />
        </label>
        {type === "custom.webhook" && (
          <CustomMappingFields
            locked={Boolean(hook)}
            auth={auth}
            onAuth={(choice) => {
              setAuth(choice);
              if (key.current) key.current.value = "";
              setCopyStatus("");
            }}
            paths={paths}
            onPaths={setPaths}
            mapping={mapping}
            allowed={rows.map((row) => row.config["eventName"])}
          />
        )}
        <CredentialField hook={hook} type={type} auth={auth} input={key} uncopied={uncopied} copier={copier} />
        {hook?.enabled && hook.settings.custom?.auth !== "bearer" && (
          <label>
            <input type="checkbox" checked={overlap} onChange={(e) => setOverlap(e.target.checked)} />
            Accept the previous signing key for up to 10 minutes. Requires a new key and unchanged permissions. Editing,
            disabling or reloading ends this period.
          </label>
        )}
        {single ? (
          rows[0] && (
            <ResourceFields
              type={type}
              projectId={projectId}
              values={rows[0].config}
              invalid={invalid.get(rows[0].key) ?? none}
              disabled={busy}
              onChange={(config) =>
                setRows(rows.map((row, i) => (i === 0 ? { ...row, projectId, type, config } : row)))
              }
            />
          )
        ) : (
          <ScopeRows
            type={type}
            rows={rows}
            onChange={setRows}
            projects={projects}
            projectId={projectId}
            invalid={invalid}
          />
        )}
        {hook && (
          <p>
            Removing access disables affected triggers and cancels unsent work. Linked triggers:{" "}
            {hook.triggers.map((t) => t.name).join(", ") || "None"}.
          </p>
        )}
        {problem && <Problem message={problem} />}
        {failure && (
          <SaveFailure
            error={failure}
            fallback="Could not save. Check for a changed webhook or reused secret, then re-enter the secret."
          />
        )}
        {failure && cleared && (
          <p className="trg-muted">The secret field was cleared. Enter the secret again to save.</p>
        )}
        <div className="trg-actions">
          <Button tone="primary" onClick={() => save()}>
            Save webhook
          </Button>
          <Button onClick={discard.leave}>Cancel</Button>
        </div>
      </fieldset>
      {discard.confirm}
      {removing && hook && (
        <Confirm
          title={`Remove access from ${hook.settings.label}?`}
          label="Remove access and save"
          danger
          pending={false}
          onClose={() => setRemoving(undefined)}
          onConfirm={() => {
            setRemoving(undefined);
            save(true);
          }}
        >
          <p>Saving stops this webhook delivering for:</p>
          <ul>
            {removing.map((scope) => (
              <li key={JSON.stringify(scope)}>
                {projectName(scope.projectId)} <code>{idsOf(kinds[scope.type], scope.config)}</code>
              </li>
            ))}
          </ul>
          <p>
            Triggers that use this access are disabled until manually reactivated, and their unsent work is cancelled.
            Linked triggers in {lost.size === 1 ? "this project" : "these projects"}:{" "}
            {affected.map((trigger) => trigger.name).join(", ") || "None"}.
          </p>
        </Confirm>
      )}
    </>
  );
}
