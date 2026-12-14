import { Inputs } from "./inputs";
import { useSdk } from "@get-bb/plugin-sdk/app";
import { BranchPicker, DetailRow } from "../bb";
import { useQuery } from "@tanstack/react-query";
import type { Execution, Receipt } from "../../factory/contract";
import { queries } from "../data/queries";
import { Picker } from "../shared/picker";
import { Button } from "bb-plugins-ui";
import { Failure, Problem } from "../shared/failure";
import "./workers.css";

export function routing(projectId: string, hostId?: string | null, environmentId?: string | null) {
  if (environmentId) return { kind: "environment" as const, environmentId };
  if (hostId) return { kind: "host" as const, hostId };
  return { kind: "project" as const, projectId };
}

export function Destination({ value }: { value: NonNullable<Receipt["destination"]> }) {
  return (
    <div>
      <DetailRow label="Machine">
        <span title={value.hostId ?? undefined}>{value.machine}</span>
      </DetailRow>
      <DetailRow label="Workspace">
        <span title={value.environmentId ?? undefined}>{value.workspace}</span>
      </DetailRow>
      {value.pending && <p className="trg-muted">Requested destination. Waiting for BB to confirm the environment.</p>}
      {value.branch && <DetailRow label="Branch">{value.branch}</DetailRow>}
    </div>
  );
}

export function RunDestination({ run }: { run: Receipt }) {
  const requested = run.requestedDestination;
  const actual = run.destination;
  if (!actual) return null;
  if (!requested || actual.pending || (!actual.environmentId && !actual.issue)) return <Destination value={actual} />;
  return (
    <div>
      {actual.issue === "mismatch" && (
        <p role="alert">
          BB reported a different destination than requested. Check the worker thread before continuing.
        </p>
      )}
      {actual.issue === "unconfirmed" && (
        <p role="alert">BB could not confirm the worker environment. Check the thread before retrying.</p>
      )}
      <strong>Requested</strong>
      <Destination value={requested} />
      {actual.issue === "mismatch" && requested.environmentId && (
        <DetailRow label="Environment ID">{requested.environmentId}</DetailRow>
      )}
      <strong>{actual.issue && !actual.hostId ? "Reported by BB" : "Actual"}</strong>
      <Destination value={actual} />
      {actual.issue === "mismatch" && actual.environmentId && actual.hostId && (
        <DetailRow label="Environment ID">{actual.environmentId}</DetailRow>
      )}
    </div>
  );
}

export function ExecutionFields({
  projectId,
  value,
  onChange,
  server,
  defaultHost,
}: {
  projectId: string;
  value: Execution | undefined;
  onChange: (next: Execution | undefined) => void;
  server: boolean;
  defaultHost: string | undefined;
}) {
  const sdk = useSdk();
  const machine = value?.machine ?? { type: "default" };
  const workspace = value?.workspace;
  const hostId = machine.type === "existing" ? machine.hostId : machine.type === "default" ? defaultHost : undefined;
  const hosts = useQuery(
    { queryKey: ["machines"], queryFn: () => sdk.hosts.list({ includeCreating: true }), enabled: !server },
    queries,
  );
  const machines = useQuery(
    { queryKey: ["machine-providers"], queryFn: () => sdk.hosts.experimental_listProviders(), enabled: !server },
    queries,
  );
  const providers = useQuery(
    {
      queryKey: ["environment-providers", projectId, hostId],
      queryFn: () => sdk.environments.listProviders({ projectId, ...(hostId && { hostId }) }),
      enabled: !server,
    },
    queries,
  );
  const failed = hosts.error ?? machines.error ?? providers.error;
  if (server)
    return (
      <div>
        <p>This provider runs on the BB server and chooses where to work.</p>
        {value && <Button onClick={() => onChange(undefined)}>Clear saved machine and workspace</Button>}
      </div>
    );
  const host = hosts.data?.find((h) => h.id === hostId);
  const fresh = machines.data?.find((p) => machine.type === "new" && p.id === machine.machineProviderId);
  const environment = providers.data?.find(
    (p) => workspace?.type === "provider" && p.id === workspace.environmentProviderId,
  );
  const changeWorkspace = (next: Execution["workspace"]) => onChange({ machine, workspace: next });
  return (
    <section className="trg-stack fd-form" aria-label="Execution">
      <div className="fd-fields">
        <div>
          Machine
          <Picker
            label="Machine"
            listLabel="BB machines"
            placeholder="Choose machine"
            value={
              machine.type === "default"
                ? "default"
                : machine.type === "existing"
                  ? machine.hostId
                  : "new/" + machine.machineProviderId
            }
            choices={[
              {
                value: "default",
                label: "Project default",
                ...(defaultHost && { note: hosts.data?.find((h) => h.id === defaultHost)?.name ?? defaultHost }),
              },
              ...(hosts.data ?? [])
                .filter((h) => !h.ownerThreadId)
                .map((h) => ({
                  value: h.id,
                  label: h.name,
                  note: h.lifecycle.phase === "active" ? h.status : h.lifecycle.phase,
                })),
              ...(machines.data ?? [])
                .filter((p) => p.id !== "manual")
                .map((p) => ({ value: "new/" + p.id, label: "New machine from " + p.displayName })),
            ]}
            onChange={(id) => {
              const next: Execution["machine"] =
                id === "default"
                  ? { type: "default" }
                  : id.startsWith("new/")
                    ? { type: "new", machineProviderId: id.slice(4) }
                    : { type: "existing", hostId: id };
              if (next.type === "new" && machine.type === "new" && next.machineProviderId === machine.machineProviderId)
                return;
              onChange(
                next.type === "default" && !workspace
                  ? undefined
                  : { machine: next, workspace: workspace ?? { type: "checkout" } },
              );
            }}
          />
        </div>
        <div>
          Workspace
          <Picker
            label="Workspace"
            listLabel="BB workspaces"
            placeholder="Choose workspace"
            value={
              workspace?.type === "provider"
                ? "provider/" + workspace.environmentProviderId
                : (workspace?.type ?? "auto")
            }
            choices={[
              ...(machine.type === "default" ? [{ value: "auto", label: "Automatic" }] : []),
              { value: "checkout", label: "Project checkout" },
              { value: "worktree", label: "New worktree" },
              ...(providers.data ?? [])
                .filter(
                  (p) =>
                    !["git-worktree", "project-checkout"].includes(p.id) &&
                    (!p.machineProviderId || p.machineProviderId === (fresh?.id ?? host?.machineProviderId)),
                )
                .map((p) => ({
                  value: "provider/" + p.id,
                  label: p.displayName,
                  ...(p.availability && p.availability.status !== "available" && { note: p.availability.message }),
                })),
            ]}
            onChange={(id) =>
              id === "auto"
                ? onChange(undefined)
                : changeWorkspace(
                    id === "checkout" || id === "worktree"
                      ? { type: id }
                      : { type: "provider", environmentProviderId: id.slice(9) },
                  )
            }
          />
        </div>
      </div>
      {!value && (
        <p className="trg-muted">
          Uses the current thread’s environment when available. Other runs use the project default.
        </p>
      )}
      {value && <p className="trg-muted">Saved in BB only. This choice stays out of factory files.</p>}
      {workspace?.type === "provider" &&
        providers.data &&
        (!environment ||
          (environment.machineProviderId &&
            environment.machineProviderId !== (fresh?.id ?? host?.machineProviderId))) && (
          <Problem message="The saved workspace is unavailable on this machine. Choose a compatible workspace or machine." />
        )}
      {hostId && hosts.data && (!host || host.status !== "connected" || host.lifecycle.phase !== "active") && (
        <Problem message="This machine is unavailable. Reconnect it or choose another machine." />
      )}
      {failed && (
        <Failure
          error={failed}
          fallback="Could not load all BB execution options."
          retry={() => {
            for (const query of [hosts, machines, providers]) if (query.error) void query.refetch();
          }}
        />
      )}
      {workspace?.type === "worktree" && machine.type !== "new" && (
        <div className="trg-actions">
          <BranchPicker
            projectId={projectId}
            hostId={hostId ?? null}
            label="Base branch"
            placeholder="Default branch"
            value={workspace.baseBranch ?? null}
            onChange={(branch) => changeWorkspace({ type: "worktree", ...(branch && { baseBranch: branch }) })}
          />
          {workspace.baseBranch && (
            <Button onClick={() => changeWorkspace({ type: "worktree" })}>Use default branch</Button>
          )}
        </div>
      )}
      {workspace?.type === "worktree" && machine.type === "new" && (
        <label>
          Base branch
          <input
            maxLength={256}
            placeholder="Default branch"
            value={workspace.baseBranch ?? ""}
            onChange={(e) =>
              changeWorkspace({ type: "worktree", ...(e.target.value && { baseBranch: e.target.value }) })
            }
          />
        </label>
      )}
      {machine.type === "new" && (
        <p>
          Each approved run creates a machine and may incur charges. Models and permissions are previewed from the
          project until BB creates the machine.
        </p>
      )}
      {machine.type === "new" && fresh?.inputs != null && (
        <Inputs
          schema={fresh.inputs}
          label="Machine"
          required={!fresh.acceptsEmptyInputs}
          value={machine.inputs}
          onChange={(inputs) =>
            onChange({
              machine: { type: "new", machineProviderId: machine.machineProviderId, ...(inputs && { inputs }) },
              workspace: workspace ?? { type: "checkout" },
            })
          }
        />
      )}
      {workspace?.type === "provider" && environment?.inputs != null && (
        <Inputs
          schema={environment.inputs}
          label="Workspace"
          required={!environment.acceptsEmptyInputs}
          value={workspace.inputs}
          onChange={(inputs) =>
            changeWorkspace({
              type: "provider",
              environmentProviderId: workspace.environmentProviderId,
              ...(inputs && { inputs }),
            })
          }
        />
      )}
    </section>
  );
}
