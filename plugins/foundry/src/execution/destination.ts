import type { PluginBbSdk } from "@get-bb/plugin-sdk";
import { createHash } from "node:crypto";
import { Ajv2020 } from "ajv/dist/2020";
import { z } from "zod";
import { TriggerError } from "../core/errors";
import type { Invocation, Receipt, Worker } from "../factory/contract";

type Project = Awaited<ReturnType<PluginBbSdk["projects"]["get"]>>;
type Environment = Parameters<PluginBbSdk["threads"]["spawn"]>[0]["environment"];
type Location = Receipt["destination"];
type Provider = Awaited<ReturnType<PluginBbSdk["hosts"]["experimental_listProviders"]>>[number];

export function blocked(): never {
  throw new TriggerError("destination_unavailable");
}
function inputs(
  kind: "machine" | "workspace",
  provider: Pick<Provider, "inputs" | "acceptsEmptyInputs">,
  text?: string,
) {
  const invalid = () => {
    throw new TriggerError(kind === "machine" ? "invalid_machine_inputs" : "invalid_workspace_inputs");
  };
  if (!text) return provider.acceptsEmptyInputs ? null : invalid();
  const value = z.json().parse(JSON.parse(text));
  if (
    (value === null && !provider.acceptsEmptyInputs) ||
    !provider.inputs ||
    typeof provider.inputs !== "object" ||
    !new Ajv2020({ strict: false }).validate(provider.inputs, value)
  )
    invalid();
  return value;
}

/** Only BB-confirmed identities belong in the actual destination. Keep the launch request separately. */
export async function actual(
  sdk: PluginBbSdk,
  projectId: string,
  environmentId: string | null,
  requested: Location,
  terminal: boolean,
): Promise<Location | null> {
  const mismatch = !!(environmentId && requested.environmentId && environmentId !== requested.environmentId);
  const unresolved: Location = {
    environmentId,
    hostId: null,
    machine: "Unconfirmed",
    workspace: environmentId ?? "Unconfirmed",
    branch: null,
    issue: mismatch ? "mismatch" : "unconfirmed",
  };
  if (!environmentId) return terminal ? unresolved : null;
  const env = await sdk.environments.get({ environmentId }).catch(() => null);
  if (!env) return terminal || mismatch ? unresolved : null;
  if (env.projectId !== projectId || env.id !== environmentId) return { ...unresolved, issue: "mismatch" };
  if (env.status !== "ready") {
    return terminal || mismatch || env.status === "destroyed" || env.status === "error" ? unresolved : null;
  }
  const host = (await sdk.hosts.list().catch(() => [])).find((h) => h.id === env.hostId);
  return {
    hostId: env.hostId,
    environmentId,
    machine: host?.name ?? env.hostId,
    workspace: env.name || env.path || environmentId,
    branch: env.branchName,
    ...((mismatch || (requested.hostId && requested.hostId !== env.hostId)) && { issue: "mismatch" as const }),
  };
}

export async function resolve(sdk: PluginBbSdk, project: Project, worker: Worker, origin: Invocation["origin"]) {
  const projectId = project.id;
  const { execution } = worker;
  const parent = origin.kind === "conversation" ? await sdk.threads.get({ threadId: origin.threadId }) : null;
  if (
    parent &&
    (origin.kind !== "conversation" ||
      parent.projectId !== projectId ||
      parent.environmentId !== origin.environmentId ||
      parent.archivedAt ||
      parent.deletedAt)
  )
    blocked();
  const reuse = origin.kind === "conversation" && (origin.reuse ?? (!execution && !!origin.environmentId));
  const machine = execution?.machine;
  const provision = !reuse && machine?.type === "new";
  const server = (await sdk.providers.list()).find((p) => p.id === worker.harness.type)?.placement === "server";
  function result(environment: Environment, location: Location, ceiling?: Invocation["permissionMode"]) {
    const token = createHash("sha256")
      .update(JSON.stringify([worker.name, worker.revision, projectId, environment, location]))
      .digest("hex");
    return { environment, location, ceiling, parent, preview: { ...location, token, provision } };
  }
  const generic = { hostId: null, environmentId: null, branch: null };
  if (server) {
    if (execution || (origin.kind === "conversation" && origin.reuse)) blocked();
    return result(
      { type: "project-default" },
      { ...generic, machine: "BB server", workspace: "Agent chooses where to work" },
    );
  }
  const env = reuse ? await sdk.environments.get({ environmentId: parent?.environmentId ?? blocked() }) : null;
  if (
    env &&
    (env.projectId !== projectId ||
      env.id !== parent?.environmentId ||
      env.status !== "ready" ||
      env.lifecycle.phase !== "active")
  )
    blocked();
  const source = project.sources.find(
    (s) => s.projectId === projectId && (machine?.type === "existing" ? s.hostId === machine.hostId : s.isDefault),
  );
  const hostId =
    env?.hostId ?? (provision ? null : machine?.type === "existing" ? machine.hostId : (source?.hostId ?? null));
  const host = hostId ? ((await sdk.hosts.list()).find((h) => h.id === hostId) ?? blocked()) : null;
  if (host && (host.status !== "connected" || host.lifecycle.phase !== "active" || (!env && host.ownerThreadId)))
    blocked();
  if (env)
    return result(
      { type: "reuse", environmentId: env.id },
      {
        hostId,
        environmentId: env.id,
        machine: host?.name ?? blocked(),
        workspace: env.name || env.path || env.id,
        branch: env.branchName,
      },
      host?.maxPermissionMode,
    );
  const workspace = execution?.workspace ?? { type: "checkout" };
  const location = { ...generic, hostId, machine: host?.name ?? "" };
  if (!provision && !hostId) blocked();
  if (!provision && workspace.type !== "provider") {
    if (!source || !hostId) blocked();
    const branch = workspace.type === "worktree" ? workspace.baseBranch : null;
    return result(
      {
        type: "host",
        hostId,
        workspace:
          workspace.type === "checkout"
            ? { type: "unmanaged", path: source.path }
            : { type: "managed-worktree", baseBranch: branch ? { kind: "named", name: branch } : { kind: "default" } },
      },
      { ...location, workspace: workspace.type === "worktree" ? "New worktree" : source.path, branch: branch ?? null },
      host?.maxPermissionMode,
    );
  }
  const providerId =
    workspace.type === "provider"
      ? workspace.environmentProviderId
      : workspace.type === "checkout"
        ? "project-checkout"
        : "git-worktree";
  const providers = await sdk.environments.listProviders({ projectId, ...(hostId && { hostId }) });
  const provider = providers.find((p) => p.id === providerId) ?? blocked();
  const availability = hostId ? (provider.machineAvailability[hostId] ?? provider.availability) : provider.availability;
  if (
    (availability && availability.status !== "available") ||
    ((provider.requires.gitRemote || (provision && provider.requires.projectCheckout)) && !project.gitRemoteUrl) ||
    (!provision && provider.requires.projectCheckout && !source)
  )
    blocked();
  const fresh = provision
    ? ((await sdk.hosts.experimental_listProviders()).find(
        (p) => p.id === machine.machineProviderId && p.id !== "manual",
      ) ?? blocked())
    : null;
  if (provider.machineProviderId && provider.machineProviderId !== (fresh?.id ?? host?.machineProviderId)) blocked();
  return result(
    {
      type: "provider",
      environmentProviderId: provider.environmentProviderId ?? provider.id,
      inputs: inputs(
        "workspace",
        provider,
        workspace.type === "provider"
          ? workspace.inputs
          : workspace.type === "worktree" && workspace.baseBranch
            ? JSON.stringify({ branch: { kind: "named", name: workspace.baseBranch } })
            : undefined,
      ),
      machine:
        fresh && provision
          ? { type: "new", machineProviderId: fresh.id, inputs: inputs("machine", fresh, machine.inputs) }
          : { type: "existing", hostId: hostId ?? blocked() },
    },
    {
      ...location,
      machine: fresh ? "New machine from " + fresh.displayName : location.machine,
      workspace: provider.displayName,
      branch: workspace.type === "worktree" ? (workspace.baseBranch ?? null) : null,
    },
    host?.maxPermissionMode,
  );
}
