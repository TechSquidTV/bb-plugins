import { plural } from "../shared/text";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "bb-plugins-ui";
import type { Binding, Directory, LibraryWorker } from "../../factory/contract";
import { Disclosure } from "../shared/disclosure";
import { IconLabel } from "../shared/icon";
import { Time } from "../shared/time";
import { ProviderName } from "../triggers/provider-select";
import { WorkerIcon } from "./appearance";
import "./workers.css";

export function WorkerCard({
  worker,
  links = [],
  disabled = false,
  children,
  copy,
  project,
  latest,
  history,
  edit,
  run,
}: {
  worker: LibraryWorker;
  disabled?: boolean;
  children?: import("react").ReactNode;
  copy?: () => void;
  project?: string;
  links?: Binding[];
  latest?: Directory["latest"][number] | undefined;
  history: () => void;
  edit: () => void;
  run: () => void;
}) {
  const nav = useBbNavigate();
  const { title, description, harness, revision } = worker;
  const stale = links.filter((b) => b.revision !== revision).length;
  const count = plural(links.length, "trigger");
  return (
    <article className="fd-worker" aria-label={title}>
      <header className="trg-actions">
        <WorkerIcon {...worker} />
        <div>
          <h3>{title}</h3>
          <code className="trg-muted">{worker.name}</code>
        </div>
      </header>
      {description && <p className="fd-description">{description}</p>}
      <div className="trg-actions fd-runtime">
        <ProviderName id={harness.type} />
        <span>{harness.model}</span>
        {harness.reasoningLevel && <span className="fd-cap">{harness.reasoningLevel}</span>}
      </div>
      {project && <span className="trg-muted">{project} only</span>}
      {children}
      {project && (
        <>
          <div className="trg-actions fd-recent">
            {latest ? (
              <>
                <span>Last run</span>
                <span className="fd-cap" data-state={latest.state}>
                  {latest.state}
                </span>
                <Time value={new Date(latest.started).toISOString()} />
              </>
            ) : (
              <span>No recent runs</span>
            )}
          </div>
          {!links.length ? (
            <span className="trg-muted">No triggers</span>
          ) : (
            <Disclosure
              label={
                <>
                  {count}
                  {stale > 0 && <span className="fd-stale">{stale} to review</span>}
                </>
              }
            >
              <div className="trg-actions">
                {links.map((b) => (
                  <Button
                    key={b.triggerId}
                    onClick={() => nav.toPluginPanel("manage", { subPath: b.projectId + "/" + b.triggerId })}
                  >
                    {b.revision !== revision ? "Review changes" : "Trigger"} <code>{b.triggerId}</code>
                  </Button>
                ))}
              </div>
            </Disclosure>
          )}
        </>
      )}
      <footer className="trg-actions">
        <Button tone="ghost" onClick={history}>
          History
        </Button>
        <Button tone="ghost" onClick={edit}>
          Edit
        </Button>
        {copy && (
          <Button tone="ghost" onClick={copy}>
            Copy to library
          </Button>
        )}
        <Button disabled={disabled} onClick={run}>
          <IconLabel name="Play">Run</IconLabel>
        </Button>
      </footer>
    </article>
  );
}
