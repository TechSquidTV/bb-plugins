import { Destination, RunDestination, routing } from "./execution";
import { useProviders, PermissionModePicker } from "../bb";
import { draftMentions } from "./instructions";
import { Patch } from "./patch";
import { Configuration } from "./configuration";
import { useBbNavigate, useRpc, useComposer } from "@get-bb/plugin-sdk/app";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ProjectSelect } from "../shared/project-select";
import type { Project } from "../data/queries";
import type { Invocation, Worker, LibraryWorker } from "../../factory/contract";
import type { managementContract } from "../../management-contract";
import { queries, refreshProject } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { Dialog } from "bb-plugins-ui";
import { Failure, Problem } from "../shared/failure";
import "./workers.css";

export function Run({
  worker,
  projectId: initialProject,
  projects,
  projectName,
  origin,
  initial = "",
  context = "",
  close,
}: {
  worker: Worker | LibraryWorker;
  projectId: string;
  projects?: Project[] | undefined;
  projectName?: string | undefined;
  origin: Invocation["origin"];
  initial?: string;
  context?: string;
  close: () => void;
}) {
  const [projectId, chooseProject] = useState(initialProject);
  const rpc = useRpc<typeof managementContract>();
  const navigate = useBbNavigate();
  const [permissionMode, chooseMode] = useState<Invocation["permissionMode"]>("auto");
  const [request, setRequest] = useState(initial);
  const [requestId] = useState(() => crypto.randomUUID());
  const { providers } = useProviders();
  const server = providers.find((p) => p.id === worker.harness.type)?.placement === "server";
  const [reuse, setReuse] = useState(
    !("execution" in worker && worker.execution) && origin.kind === "conversation" && !!origin.environmentId,
  );
  const [consent, approve] = useState("");
  const selection = {
    ...(!("role" in worker) && { library: true as const }),
    projectId,
    name: worker.name,
    revision: worker.revision,
    origin: origin.kind === "conversation" ? { ...origin, reuse: !server && reuse } : origin,
  };
  const preview = useQuery(
    {
      queryKey: ["destination", selection],
      enabled: Boolean(projectId),
      queryFn: () => rpc.call("workers.destination", selection),
      gcTime: 0,
    },
    queries,
  );
  const target = preview.data;
  const diff = useMutation(
    {
      gcTime: 0,
      mutationFn: () => {
        if (origin.kind !== "conversation") throw new Error();
        return rpc.call("workers.diff", { projectId, threadId: origin.threadId });
      },
    },
    queries,
  );
  const action = useMutation(
    {
      mutationFn: () =>
        rpc.call("workers.run", {
          ...selection,
          destinationToken: target?.token,
          provision: !!target && target.provision && consent === target.token,
          permissionMode,
          origin:
            selection.origin.kind === "conversation" && diff.data
              ? { ...selection.origin, digest: diff.data.digest }
              : selection.origin,
          request: request.trim(),
          requestId,
          confirm: true,
        }),
      onSuccess: () => refreshProject(projectId),
    },
    queries,
  );
  const thread = action.data?.threadId;
  return (
    <Dialog
      hostMenu
      className={diff.data ? "fd-files-dialog" : ""}
      title={"Run " + worker.title}
      onClose={close}
      busy={action.isPending}
    >
      <div className="trg-stack fd-form">
        {projectName && <strong>Project — {projectName}</strong>}
        {projects && (
          <label>
            Project
            <ProjectSelect
              projects={projects}
              value={projectId}
              disabled={action.isPending || action.isSuccess}
              onChange={(id) => {
                chooseProject(id);
                approve("");
                chooseMode("auto");
                action.reset();
              }}
            />
          </label>
        )}
        <Configuration worker={worker} />
        <p>Revision {worker.revision} can change files.</p>
        {!server && origin.kind === "conversation" && origin.environmentId && !action.data && (
          <label className="fd-check">
            <input
              type="checkbox"
              checked={reuse}
              disabled={action.isPending}
              onChange={(e) => {
                setReuse(e.target.checked);
                approve("");
                chooseMode("auto");
                diff.reset();
              }}
            />
            Use this thread’s environment
          </label>
        )}
        {action.data?.destination ? (
          <RunDestination run={action.data} />
        ) : preview.error ? (
          <>
            <Failure error={preview.error} fallback="Cannot resolve this destination." />
            <Button onClick={() => void preview.refetch()}>Check again</Button>
          </>
        ) : target ? (
          <Destination value={target} />
        ) : !projectId ? (
          <p className="trg-muted">Choose a project to check where this run goes.</p>
        ) : (
          <p>Checking destination…</p>
        )}
        {target?.provision && !action.data && (
          <label className="fd-check">
            <input
              type="checkbox"
              disabled={action.isPending}
              checked={consent === target.token}
              onChange={(e) => approve(e.target.checked ? target.token : "")}
            />
            Create a new machine for this run. Charges may apply. BB checks the machine after provisioning.
          </label>
        )}
        <div className="trg-actions fd-leading">
          <strong>Permissions</strong>
          <PermissionModePicker
            providerId={worker.harness.type}
            routing={routing(projectId, target?.hostId, target?.environmentId)}
            disabled={!target || preview.isError || action.isPending || action.isSuccess}
            value={permissionMode}
            onChange={chooseMode}
          />
        </div>
        {permissionMode === "full" && (
          <p role="alert">Full access applies to this run. Only proceed if you trust the instructions and inputs.</p>
        )}
        <div>
          <strong>Worker instructions</strong>
          <pre>{worker.instructions}</pre>
        </div>
        {context && <pre>{context}</pre>}
        {origin.kind === "conversation" && origin.environmentId && !action.data && (
          <div>
            {diff.data ? (
              <>
                <Button disabled={action.isPending} onClick={() => diff.reset()}>
                  Remove diff
                </Button>
                <p>{diff.data.summary}</p>
                {(!reuse || server) && (
                  <p role="alert">This sends the thread’s uncommitted diff to the selected destination.</p>
                )}
                <Patch patch={diff.data.patch} />
              </>
            ) : (
              <Button disabled={action.isPending || diff.isPending} onClick={() => diff.mutate()}>
                Preview uncommitted diff
              </Button>
            )}
            {diff.error && (
              <Failure
                error={diff.error}
                fallback="No complete text diff available. Check the working tree and patch size."
                retry={() => diff.mutate()}
              />
            )}
          </div>
        )}
        <label>
          Request
          <textarea
            rows={6}
            maxLength={24000}
            value={request}
            disabled={action.isPending || action.isSuccess}
            onChange={(e) => setRequest(e.target.value)}
          />
        </label>
        <p>
          BB resolves saved references when the worker runs. Include the exact diff when reviewing uncommitted changes.
        </p>
        {action.error && (
          <Failure
            error={action.error}
            fallback="Could not confirm delivery. Check Activity → Worker runs before retrying."
          />
        )}
        {action.data && !thread && <Problem message="Delivery unknown. Check BB before starting another run." />}
        <div className="trg-actions">
          <Button disabled={action.isPending} onClick={close}>
            Close
          </Button>
          {thread ? (
            <Button
              tone="primary"
              onClick={() => {
                close();
                navigate.toThread(thread);
              }}
            >
              Open worker thread
            </Button>
          ) : (
            !action.data && (
              <Button
                tone="primary"
                disabled={
                  !target ||
                  preview.isError ||
                  preview.isFetching ||
                  (target.provision && consent !== target.token) ||
                  action.isPending ||
                  diff.isPending ||
                  !request.trim()
                }
                onClick={() => action.mutate()}
              >
                Run with saved model
              </Button>
            )
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function WorkerBanner() {
  const composer = useComposer();
  const rpc = useRpc<typeof managementContract>();
  const { scope, draft } = composer;
  const projectId = scope.kind === "thread" ? scope.projectId : "";
  const [pill] = draft.mentions;
  const token = pill?.kind === "plugin" && pill.pluginId === "foundry" && pill.provider === "workers" ? pill.id : "";
  const [selected, select] = useState<typeof draft | null>(null);
  const query = useQuery(
    {
      queryKey: ["project", projectId, "mention", token],
      enabled: Boolean(token && projectId),
      queryFn: () => rpc.call("workers.lookup", { projectId, token }),
    },
    queries,
  );
  if (!token || !pill || scope.kind !== "thread") return null;
  const valid = draft.mentions.length === 1 && !draft.attachments.length && !composer.isSubmitting;
  const worker = query.data;
  return (
    <div className="bbui trg-header trg-actions">
      <span>
        {worker
          ? worker.title + " using " + worker.harness.model
          : query.isError
            ? "Select the worker again"
            : "Loading worker…"}
      </span>
      {valid ? (
        <>
          <Button disabled={!worker || query.isError} onClick={() => select(draft)}>
            Run with saved model
          </Button>
          <Button
            disabled={!worker || query.isError}
            onClick={() => {
              if (worker)
                composer.replace((current) =>
                  current.text !== draft.text ||
                  current.attachments.length ||
                  current.mentions.length !== 1 ||
                  current.mentions[0]?.kind !== "plugin" ||
                  current.mentions[0].id !== token ||
                  current.mentions[0].pluginId !== "foundry" ||
                  current.mentions[0].provider !== "workers" ||
                  current.mentions[0].from !== pill.from ||
                  current.mentions[0].to !== pill.to
                    ? current
                    : {
                        text:
                          worker.instructions +
                          "\n\n" +
                          (draft.text.slice(0, pill.from) + draft.text.slice(pill.to)).trim(),
                        mentions: draftMentions(worker),
                      },
                );
            }}
          >
            Insert instructions in this thread
          </Button>
        </>
      ) : (
        <span>Use one worker in a project thread, without attachments.</span>
      )}
      <small>Send uses this thread only.</small>
      {selected === draft && valid && worker && !query.isError && (
        <Run
          worker={worker}
          projectId={projectId}
          origin={{ kind: "conversation", threadId: scope.threadId, environmentId: scope.environmentId }}
          initial={(draft.text.slice(0, pill.from) + draft.text.slice(pill.to)).trim()}
          close={() => select(null)}
        />
      )}
    </div>
  );
}
