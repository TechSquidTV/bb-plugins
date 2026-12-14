import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { type Worker, type Directory, type Invocation } from "../../factory/contract";
import { Button } from "bb-plugins-ui";
import { permissionLabels } from "../shared/permissions";
import { formatDateTime } from "../shared/time";
import { RunDestination } from "./execution";
import { ModelName, originLabels } from "./directory";
import "./workers.css";
export type Selection = { worker: Worker; origin: Invocation["origin"]; initial?: string; context?: string };
export function WorkerActivity({
  data,
  start,
  pages,
  setPages,
}: {
  data: Directory;
  start: (value: Selection) => void;
  pages: number[];
  setPages: (pages: number[]) => void;
}) {
  const nav = useBbNavigate();
  return (
    <>
      <h3>Awaiting approval</h3>
      {!data.pending.length && <p className="trg-muted">No pending worker requests.</p>}
      {data.pending.map((j) => {
        const worker = data.workers.find((w) => w.name === j.name);
        return (
          worker && (
            <div className="fd-item" key={j.triggerId + j.eventId}>
              <strong>{worker.title}</strong>
              <span>{j.brief}</span>
              <Button
                onClick={() =>
                  start({
                    worker,
                    origin: { kind: "automation", triggerId: j.triggerId, eventId: j.eventId },
                    initial: "Follow the reviewed trigger instructions.",
                    context: j.brief + "\n" + j.context,
                  })
                }
              >
                Review
              </Button>
            </div>
          )
        );
      })}
      {(pages.length > 0 || data.nextPending) && (
        <div className="trg-actions">
          <Button disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>
            Newer requests
          </Button>
          <Button
            disabled={!data.nextPending}
            onClick={() => {
              if (data.nextPending) setPages([...pages, data.nextPending]);
            }}
          >
            Older requests
          </Button>
        </div>
      )}
      <h3>Worker runs</h3>
      {!data.runs.length && <p className="trg-muted">No worker runs yet.</p>}
      {data.runs.map((r) => (
        <div key={r.requestId} className="fd-item">
          <div>
            <strong>{r.name}</strong>
            <p className="trg-muted">
              {r.library ? "Library revision" : "Revision"} {r.revision}
            </p>
          </div>
          <div>
            <span>{originLabels[r.origin.kind]}</span>
            <p className="trg-muted">{formatDateTime(r.started)}</p>
          </div>
          <ModelName harness={r.harness} />
          <div>
            <strong>{r.state}</strong>
            <RunDestination run={r} />
            <p className="trg-muted">{permissionLabels[r.permissionMode]}</p>
          </div>
          {r.threadId && (
            <Button
              onClick={() => {
                if (r.threadId) nav.toThread(r.threadId);
              }}
            >
              Open thread
            </Button>
          )}
        </div>
      ))}
    </>
  );
}
