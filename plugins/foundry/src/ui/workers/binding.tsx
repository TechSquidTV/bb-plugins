import type { managementContract } from "../../management-contract";
import { useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { type Directory, type LibraryWorker } from "../../factory/contract";
import { type Trigger } from "../../core/model";
import { queries, refreshProject } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { Failure } from "../shared/failure";
import { useAvailableWorkers, useWorkers } from "./directory";
import "./workers.css";
export function BindingEditor({ trigger }: { trigger: Trigger }) {
  const { data } = useWorkers(trigger.projectId);
  const available = useAvailableWorkers(data, !trigger.enabled);
  return data && (data.workers.length || available.length) ? (
    <BindingForm key={trigger.id + trigger.revision} trigger={trigger} data={data} available={available} />
  ) : null;
}
function BindingForm({ trigger, data, available }: { trigger: Trigger; data: Directory; available: LibraryWorker[] }) {
  const rpc = useRpc<typeof managementContract>();
  const link = data.bindings.find((b) => b.triggerId === trigger.id);
  const [name, choose] = useState(link?.name ?? "");
  const [brief, set] = useState(link?.brief ?? "");
  const worker = data.workers.find((w) => w.name === name);
  const shared = available.find((w) => w.name === name);
  const save = useMutation(
    {
      mutationFn: async () => {
        const target =
          worker ??
          (shared &&
            (await rpc.call("library.pin", {
              projectId: trigger.projectId,
              name,
              revision: shared.revision,
              expected: 0,
              linked: data.linked,
            })));
        if (!target) throw new Error();
        return rpc.call("workers.bind", {
          projectId: trigger.projectId,
          name,
          revision: target.revision,
          triggerId: trigger.id,
          triggerRevision: trigger.revision,
          brief,
        });
      },
      onSettled: () => refreshProject(trigger.projectId),
    },
    queries,
  );
  const disconnect = useMutation(
    {
      mutationFn: async () => {
        if (!link) throw new Error();
        return rpc.call("workers.unbind", link);
      },
      onSuccess: () => {
        choose("");
        set("");
        save.reset();
        refreshProject(trigger.projectId);
      },
    },
    queries,
  );
  return (
    <section>
      <h3>{link ? "Request " + link.name + " revision " + link.revision + " after review" : "Connect a worker"}</h3>
      <div className="trg-stack fd-form">
        {link && link.revision !== data.workers.find((w) => w.name === link.name)?.revision && (
          <p role="alert">Worker changed. Disable and review the binding.</p>
        )}
        <label>
          Worker
          <select disabled={trigger.enabled} value={name} onChange={(e) => choose(e.target.value)}>
            <option value="">Select worker</option>
            {data.workers.map((w) => (
              <option key={w.name} value={w.name}>
                {w.title} (revision {w.revision})
              </option>
            ))}
            {available.map((w) => (
              <option key={w.name} value={w.name}>
                {w.title} (revision {w.revision})
              </option>
            ))}
          </select>
        </label>
        {shared && (
          <>
            <pre>{shared.instructions}</pre>
            <p>Saving adds revision {shared.revision} to this project. Future edits require a separate update.</p>
            {data.linked && <p role="alert">This writes the worker file in the linked repository.</p>}
          </>
        )}
        <label>
          Invocation instructions
          <textarea disabled={trigger.enabled} value={brief} onChange={(e) => set(e.target.value)} />
        </label>
        {trigger.enabled ? (
          <p>Disable before editing.</p>
        ) : (
          <Button
            disabled={(!worker && !shared) || !brief.trim() || save.isPending || disconnect.isPending}
            onClick={() => save.mutate()}
          >
            Save binding for future matches
          </Button>
        )}
        {!trigger.enabled && link && (
          <Button disabled={save.isPending || disconnect.isPending} onClick={() => disconnect.mutate()}>
            Disconnect worker
          </Button>
        )}
        {disconnect.error && <Failure error={disconnect.error} fallback="Could not disconnect worker." />}
        {save.error && <Failure error={save.error} fallback="Could not connect worker." />}
        {save.isSuccess && <p role="status">Saved. Review requests in Activity → Worker runs.</p>}
      </div>
    </section>
  );
}
