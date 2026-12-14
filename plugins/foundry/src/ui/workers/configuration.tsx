import { DetailRow } from "../bb";
import type { Definition, LibraryWorker } from "../../factory/contract";
import { ProviderName } from "../triggers/provider-select";
import "./workers.css";

export function Configuration({ worker }: { worker: Definition | LibraryWorker }) {
  const { harness } = worker;
  return (
    <div>
      {worker.description && <DetailRow label="Description">{worker.description}</DetailRow>}
      {"role" in worker && <DetailRow label="Primary worker">{worker.role === "foreman" ? "Yes" : "No"}</DetailRow>}
      <DetailRow label="Provider">
        <ProviderName id={harness.type} />
      </DetailRow>
      <DetailRow label="Model">{harness.model}</DetailRow>
      <DetailRow label="Reasoning">{harness.reasoningLevel ?? "Provider default"}</DetailRow>
      {worker.mentions?.map(({ start, resource: r }) => (
        <DetailRow key={start} label={<span className="fd-cap">{r.kind}</span>}>
          {r.kind === "path"
            ? r.path
            : r.kind === "command"
              ? r.trigger + r.name
              : r.kind === "project"
                ? r.projectId
                : r.kind === "section"
                  ? r.sectionId
                  : r.kind === "thread"
                    ? r.threadId
                    : r.pluginId + "/" + r.itemId}
        </DetailRow>
      ))}
    </div>
  );
}
