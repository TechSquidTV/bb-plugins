import { useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import { PluginIcon } from "../bb";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { foundryPluginId } from "../../contract";
import type { Trigger } from "../../core/model";
import type { managementContract } from "../../management-contract";
import type { Subscription as Reader } from "../../core/views";
import { Button } from "bb-plugins-ui";
import { Confirm } from "../shared/dialog";
import { CopyId } from "../shared/copy";
import { Failure, isConflict } from "../shared/failure";
import { IconLabel } from "../shared/icon";
import { Time } from "../shared/time";
import { refreshProject, queries, type Result } from "../data/queries";
import { QueryStatus } from "../shared/query-status";

type Installed = { id: string; name: string | null; icon: string | null; enabled: boolean };

function availability(plugin: Installed | undefined) {
  if (!plugin) return "Not installed";
  return plugin.enabled ? "Installed" : "Installed, disabled";
}

function PluginName({ pluginId, plugin }: { pluginId: string; plugin: Installed | undefined }) {
  return (
    <span className="trg-plugin-name">
      <PluginIcon pluginId={pluginId} icon={plugin?.icon ?? null} className="trg-plugin-icon" />
      <strong>{plugin?.name ?? pluginId}</strong>
    </span>
  );
}

export function Subscribers({
  hasPlan,
  trigger,
  readers,
  projectName,
  notify,
}: {
  hasPlan: boolean;
  trigger: Trigger;
  readers: Reader[];
  projectName: string;
  notify: (message: string) => void;
}) {
  const rpc = useRpc<typeof managementContract>();
  const sdk = useSdk();
  const { id: triggerId, projectId, revision } = trigger;
  const [adding, setAdding] = useState(false);
  const [pluginId, setPluginId] = useState("");
  const [approval, setApproval] = useState<Result<"manage.previewGrant"> | null>(null);
  const [revoking, setRevoking] = useState<Reader | null>(null);
  const plugins = useQuery(
    {
      queryKey: ["installed-plugins"],
      queryFn: async () =>
        (await sdk.plugins.list()).plugins
          .map(({ id, name, icon, enabled }): Installed => ({ id, name, icon, enabled }))
          .filter(({ id }) => id !== foundryPluginId)
          .sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id)),
      enabled: adding || readers.length > 0,
    },
    queries,
  );
  const installed = new Map(plugins.data?.map((plugin) => [plugin.id, plugin]));
  const preview = useMutation(
    {
      mutationFn: () => rpc.call("manage.previewGrant", { projectId, triggerId, revision, pluginId }),
      onSuccess: setApproval,
    },
    queries,
  );
  const refresh = () => {
    refreshProject(projectId);
  };
  const grant = useMutation(
    {
      mutationFn: (preview: Result<"manage.previewGrant">) =>
        rpc.call("manage.grant", {
          projectId: preview.projectId,
          triggerId: preview.triggerId,
          revision: preview.revision,
          pluginId: preview.pluginId,
        }),
      onSuccess: refresh,
    },
    queries,
  );
  const revoke = useMutation(
    {
      mutationFn: (subscriptionId: string) => rpc.call("manage.revoke", { projectId, triggerId, subscriptionId }),
      onSuccess: refresh,
    },
    queries,
  );
  const conflict = isConflict(preview.error) || isConflict(grant.error);
  const selected = installed.get(pluginId);

  return (
    <div className="trg-stack">
      <div className="trg-toolbar">
        <p className="trg-muted">
          {readers.some(({ state }) => state === "active")
            ? "Grants apply to a specific revision."
            : hasPlan
              ? "No reader grants. The Tasks action is separate."
              : "No plugins receive these matches."}
        </p>
        {!trigger.archived && !adding && (
          <Button onClick={() => setAdding(true)}>
            <IconLabel name="Plus">Add subscriber</IconLabel>
          </Button>
        )}
      </div>
      {readers.length > 0 && (
        <p className="trg-meta">
          Foundry cannot verify reader support. A plugin without it never reads, so its last read stays Never.
        </p>
      )}
      {readers.length > 0 && (
        <ul className="trg-subscribers">
          {readers.map((reader) => (
            <li key={reader.subscriptionId}>
              <div className="trg-stack">
                <PluginName pluginId={reader.pluginId} plugin={installed.get(reader.pluginId)} />
                <CopyId value={reader.pluginId} label="Plugin ID" />
                <div className="trg-meta">
                  <span>Revision {reader.revision}</span>
                  <span>{reader.state === "active" ? "Active" : "Suspended"}</span>
                  {plugins.data && <span>{availability(installed.get(reader.pluginId))}</span>}
                </div>
                <div className="trg-meta">
                  Last successful read {reader.lastReadAt ? <Time value={reader.lastReadAt} /> : "Never"}
                </div>
              </div>
              <Button
                onClick={() => {
                  revoke.reset();
                  setRevoking(reader);
                }}
                aria-label={`Revoke ${reader.pluginId} revision ${reader.revision}`}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!trigger.archived && adding && (
        <div className="trg-card trg-form">
          <p>
            Choose an installed plugin. Foundry cannot verify whether it supports the reader contract, so check its
            documentation first.
          </p>
          <QueryStatus
            query={plugins}
            className=""
            loading="Loading installed plugins…"
            fallback="Could not load installed plugins."
          />
          {plugins.data?.length === 0 && <p>No other plugins are installed.</p>}
          {selected && (
            <p className="trg-meta trg-plugin-choice">
              <PluginName pluginId={selected.id} plugin={selected} /> {availability(selected)}
            </p>
          )}
          {plugins.data && plugins.data.length > 0 && (
            <label>
              Recipient plugin
              <select
                value={pluginId}
                disabled={preview.isPending}
                onChange={(event) => {
                  setPluginId(event.target.value);
                  preview.reset();
                }}
              >
                <option value="">Select a plugin</option>
                {plugins.data.map((plugin) => (
                  <option key={plugin.id} value={plugin.id}>
                    {(plugin.name ? `${plugin.name} (${plugin.id})` : plugin.id) +
                      (plugin.enabled ? "" : " — disabled")}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="trg-actions">
            <Button
              disabled={!pluginId || preview.isPending || conflict}
              onClick={() => {
                grant.reset();
                preview.mutate();
              }}
            >
              Preview grant
            </Button>
            <Button
              onClick={() => {
                setAdding(false);
                setPluginId("");
                preview.reset();
              }}
              disabled={preview.isPending}
            >
              Cancel
            </Button>
          </div>
          {preview.error && <Failure error={preview.error} fallback="Could not preview the grant." />}
          {conflict && (
            <Button
              onClick={() => {
                preview.reset();
                grant.reset();
                refresh();
              }}
            >
              Reload current revision
            </Button>
          )}
        </div>
      )}
      {!trigger.archived && approval && (
        <Confirm
          title="Approve plugin access?"
          label={conflict ? "Reload current revision" : "Confirm grant"}
          pending={grant.isPending}
          error={grant.error}
          onClose={() => setApproval(null)}
          onConfirm={() => {
            if (conflict) {
              setApproval(null);
              grant.reset();
              refresh();
              return;
            }
            grant.mutate(approval, {
              onSuccess: () => {
                notify(`Grant approved for ${approval.pluginId}.`);
                setApproval(null);
                setAdding(false);
                setPluginId("");
              },
            });
          }}
        >
          <dl className="trg-facts">
            <dt>Plugin</dt>
            <dd className="trg-stack">
              <PluginName pluginId={approval.pluginId} plugin={installed.get(approval.pluginId)} />
              <CopyId value={approval.pluginId} label="Plugin ID" />
            </dd>
            <dt>Project</dt>
            <dd>
              {projectName} <CopyId value={approval.projectId} label="Project ID" />
            </dd>
            <dt>Revision</dt>
            <dd>{approval.revision}</dd>
            <dt>Starting position</dt>
            <dd>
              {approval.startingPosition === "tail"
                ? "Future matches only, starting at approval"
                : "Existing grant keeps its starting position"}
            </dd>
            <dt>Fields</dt>
            <dd className="trg-field-list">
              {approval.fields.map((field) => (
                <code key={field}>{field}</code>
              ))}
            </dd>
          </dl>
          <p className="trg-muted">
            The recipient receives these fields only if it implements the reader contract. Foundry cannot verify that.
          </p>
        </Confirm>
      )}
      {revoking && (
        <Confirm
          title="Revoke plugin access?"
          label="Revoke access"
          danger
          pending={revoke.isPending}
          error={revoke.error}
          onClose={() => setRevoking(null)}
          onConfirm={() => {
            revoke.mutate(revoking.subscriptionId, {
              onSuccess: () => {
                notify(`Access revoked for ${revoking.pluginId}.`);
                setRevoking(null);
              },
            });
          }}
        >
          <p>
            <strong>{installed.get(revoking.pluginId)?.name ?? revoking.pluginId}</strong> (
            <code>{revoking.pluginId}</code>) loses access to revision {revoking.revision} immediately. The plugin may
            keep copies it already read.
          </p>
        </Confirm>
      )}
    </div>
  );
}
