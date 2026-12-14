import { Disclosure } from "../shared/disclosure";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { gatewayOrigin } from "../../core/webhooks";
import { errors, isErrorCode } from "../../core/errors";
import type { managementContract } from "../../management-contract";
import type { Project } from "../data/queries";
import { directoryOptions, queries } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { Picker, type Choice } from "../shared/picker";
import { useHealth } from "./health";
import { useSentryConnect } from "./webhook-writes";
import "./webhooks.css";

/** The shared message with its fix, such as the command to install or sign in to the Sentry CLI. */
function Problem({ error, retry }: { error: Error; retry?: () => void }) {
  const code = isErrorCode(error.message) ? error.message : undefined;
  return (
    <div role="alert" className="trg-stack">
      <p className="trg-error">{code ? errors[code].message : "Sentry setup failed. Try again."}</p>
      {code && (
        <p className="trg-muted">
          {errors[code].hint.split("`").map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part))}
        </p>
      )}
      {retry && (
        <div>
          <Button onClick={retry}>Check again</Button>
        </div>
      )}
    </div>
  );
}

/** Asks the Sentry CLI on the BB host. Never retried on its own: the fix happens outside BB. */
const cliQuery = { ...directoryOptions, retry: false, staleTime: 60_000 } as const;

/**
 * Connects one Sentry project to a BB project through the Sentry CLI on the BB host. Foundry creates
 * or reuses one internal integration per organization.
 */
export function SentryConnect({
  project,
  legend,
  onConnected,
  onCancel,
}: {
  project: Project;
  /** A heading where no dialog title names the form. */
  legend?: string;
  onConnected: (webhookId: string, config: { installationId: string; sentryProjectId: string }) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const rpc = useRpc<typeof managementContract>();
  const orgs = useQuery(
    {
      ...cliQuery,
      queryKey: ["sentry.organizations"] as const,
      queryFn: () => rpc.call("sentry.organizations", {}),
    },
    queries,
  );
  const [chosenOrg, setOrg] = useState("");
  const list = orgs.data?.organizations ?? [];
  const only = list.length === 1 ? list[0] : undefined;
  const organization = chosenOrg || (only?.slug ?? "");
  const projects = useQuery(
    {
      ...cliQuery,
      enabled: Boolean(organization),
      queryKey: ["sentry.projects", organization] as const,
      queryFn: () => rpc.call("sentry.projects", { organization }),
    },
    queries,
  );
  const [sentryProjectId, setProject] = useState("");
  const connect = useSentryConnect(project.id);
  const hooks = useHealth();
  const connected = new Set(
    (hooks.data ?? []).flatMap((hook) =>
      hook.settings.scopes.flatMap((scope) =>
        scope.type === "sentry.issue" && scope.projectId === project.id ? [scope.config.sentryProjectId] : [],
      ),
    ),
  );
  const available = projects.data?.projects ?? [];
  const choices: Choice[] = available.map((item) => ({
    value: item.id,
    label: item.slug,
    aliases: [item.name, item.id],
    note: connected.has(item.id) ? `Already connected to ${project.name}` : item.name,
  }));
  const [address, setAddress] = useState("");
  const configured = orgs.data?.gatewayOrigin;
  const needsGateway =
    connect.error?.message === "webhook_origin_required" ||
    (configured === null && !hooks.data?.some((h) => h.settings.provider === "sentry"));
  const parsed = gatewayOrigin.safeParse(address);
  const busy = connect.isPending;
  const rotation = connect.data && "rotationRequired" in connect.data ? connect.data.rotationRequired : undefined;
  const submit = () =>
    connect.mutate(
      {
        organization,
        sentryProjectIds: [sentryProjectId],
        ...(rotation && { rotate: rotation }),
        ...(needsGateway && parsed.success && { gatewayOrigin: parsed.data }),
      },
      {
        onSuccess: (result) => {
          if ("webhook" in result)
            onConnected(result.webhook.id, { installationId: result.installationId, sentryProjectId });
        },
      },
    );

  return (
    <fieldset className="trg-hook-editor trg-stack" disabled={busy}>
      {legend && <legend>{legend}</legend>}
      <p className="trg-muted">
        Choose a project. Foundry uses the Sentry CLI on this BB host to create or reuse an integration and store its
        secret.
      </p>
      {orgs.isPending && (
        <p role="status" className="trg-muted">
          Asking the Sentry CLI for your organizations…
        </p>
      )}
      {orgs.error && <Problem error={orgs.error} retry={() => void orgs.refetch()} />}
      {orgs.data && !list.length && (
        <Problem error={new Error("sentry_no_organizations")} retry={() => void orgs.refetch()} />
      )}
      {only && (
        <p>
          Sentry organization: <strong>{only.name}</strong>
        </p>
      )}
      {list.length > 1 && (
        <div className="trg-webhook-field">
          <label htmlFor={`${id}-org`}>Sentry organization</label>
          <select
            id={`${id}-org`}
            value={organization}
            onChange={(event) => {
              setOrg(event.target.value);
              setProject("");
              connect.reset();
            }}
          >
            <option value="">Choose an organization</option>
            {list.map((org) => (
              <option key={org.slug} value={org.slug}>
                {org.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {organization && !projects.error && (
        <div className="trg-webhook-field">
          <label htmlFor={`${id}-project`}>Sentry project</label>
          <Picker
            id={`${id}-project`}
            listLabel="Sentry projects"
            choices={choices}
            value={sentryProjectId}
            onChange={(value) => {
              setProject(value);
              connect.reset();
            }}
            disabled={busy || projects.isPending}
            placeholder={projects.isPending ? "Loading projects…" : "Search projects by name"}
            status={projects.isPending ? "Loading projects…" : undefined}
            emptyText="No matching Sentry projects."
          />
          {projects.data && !available.length && (
            <p className="trg-muted">This organization has no projects the Sentry CLI can see.</p>
          )}
        </div>
      )}
      {projects.error && <Problem error={projects.error} retry={() => void projects.refetch()} />}
      {needsGateway ? (
        <div className="trg-webhook-field">
          <label htmlFor={id + "-gateway"}>Public webhook gateway origin</label>
          <input
            id={id + "-gateway"}
            type="url"
            placeholder="https://hooks.example.com"
            value={address}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={id + "-gateway-help"}
            aria-invalid={Boolean(address && !parsed.success)}
            onChange={(event) => {
              setAddress(event.target.value);
              connect.reset();
            }}
          />
          <p className="trg-muted" id={id + "-gateway-help"}>
            Sentry needs a public HTTPS gateway that forwards only webhook requests. Enter its origin without a path.
            Never expose BB itself. This saves the address for all Foundry webhooks on this host.
          </p>
          {address && !parsed.success && (
            <p role="alert" className="trg-error">
              Use HTTPS with a hostname and optional port. Remove credentials, paths, queries and fragments.
            </p>
          )}
          <Disclosure label="Need a gateway?">
            <p>
              Run the webhook gateway on the BB host, then publish only that listener over HTTPS. Copy the public origin
              here. Saving this setting does not create a tunnel.
            </p>
            <p>
              See <code>docs/webhooks.md</code> in the Foundry plugin for setup and checks.
            </p>
          </Disclosure>
        </div>
      ) : (
        configured && <p className="trg-muted">Webhook gateway: {configured}</p>
      )}
      {rotation && (
        <div role="alert" className="trg-stack">
          <strong>Recover BB Foundry {rotation.id.slice(0, 8)}</strong>
          <p>
            Sentry hides the signing secret five minutes after creation. Foundry can rotate it and connect this project
            using the existing integration.
          </p>
          <p>
            Rotation immediately invalidates the old secret. Only proceed if no other service uses this integration.
          </p>
        </div>
      )}
      {connect.error && connect.error.message !== "webhook_origin_required" && <Problem error={connect.error} />}
      <div className="trg-actions">
        <Button
          tone="primary"
          disabled={
            !organization ||
            !!orgs.error ||
            !!projects.error ||
            !available.some((item) => item.id === sentryProjectId) ||
            (needsGateway && !parsed.success)
          }
          onClick={submit}
        >
          {busy
            ? "Setting up Sentry…"
            : rotation
              ? "Rotate secret and connect"
              : needsGateway
                ? "Save gateway and connect"
                : "Connect"}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
        {busy && (
          <span role="status" className="trg-muted">
            This can take a few seconds.
          </span>
        )}
      </div>
    </fieldset>
  );
}
