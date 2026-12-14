import type { managementContract } from "../../management-contract";
import { ExecutionFields, routing } from "./execution";
import { Instructions, submittedInstructions } from "./instructions";
import { useId, useRef, useState, useCallback } from "react";
import { useRpc, type useComposer, type FollowUpRequest, useSdk } from "@get-bb/plugin-sdk/app";
import { ProviderModelPicker, useProviders } from "../bb";
import { useMutation, useQuery } from "@tanstack/react-query";
import { definition, portable, fileLimit, type Definition, type Worker } from "../../factory/contract";
import { AppearanceFields, WorkerIcon } from "./appearance";
import { Disclosure } from "../shared/disclosure";
import { internalName, triggerName } from "../../core/model";
import { queries, refreshProject, projectKey } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { Failure, Problem } from "../shared/failure";
import { QueryStatus } from "../shared/query-status";
import { useDraftChanges } from "../triggers/draft-navigation";
import "./workers.css";
export function Editor({
  projectId,
  initial: { revision: expected, ...initial },
  count,
  linked,
  library,
  close,
}: {
  projectId: string | null;
  initial: Worker;
  count: number;
  linked: boolean;
  library: readonly Pick<Worker, "name">[];
  close: () => void;
}) {
  const rpc = useRpc<typeof managementContract>();
  const sdk = useSdk();
  const [original] = useState(initial);
  const [draft, set] = useState(original);
  const h = draft.harness;
  const { providers } = useProviders();
  const providerId = h.type || providers.find((p) => p.available)?.id || "";
  const [tierError, setTierError] = useState(false);
  const server = providers.find((p) => p.id === providerId)?.placement === "server";
  const project = useQuery(
    {
      queryKey: ["worker-project", projectId],
      enabled: !!projectId,
      queryFn: () => (projectId ? sdk.projects.get({ projectId }) : null),
    },
    queries,
  );
  const defaultHost = project.data?.sources.find((s) => s.isDefault)?.hostId;
  const machine = draft.execution?.machine;
  const hostId =
    server || machine?.type === "new" ? undefined : machine?.type === "existing" ? machine.hostId : defaultHost;
  const models = useQuery(
    {
      queryKey: ["models", projectId, providerId, hostId],
      enabled: Boolean(providerId),
      queryFn: () => sdk.providers.models({ ...(projectId && { projectId }), providerId, ...(hostId && { hostId }) }),
    },
    queries,
  );
  const model = models.data?.models.find((m) => m.id === h.model);
  const editor = useRef<ReturnType<typeof useComposer> | null>(null);
  const [dirty, markDirty] = useState(false);
  const changed = useCallback(() => markDirty(true), []);
  const [issue, report] = useState("");
  const id = useId();
  const duplicate = !expected && library.some((w) => w.name === draft.name);
  // The ID is also the worker's file and CLI name, so it follows the same rule as a trigger name.
  const malformed = !expected && !!draft.name && !triggerName.safeParse(draft.name).success;
  const unsaved = "Could not save. Check the instructions and remove any attachments.";
  /** Shows why the worker cannot be saved and fails the composer's submission with the same reason. */
  function refuse(message: string): never {
    report(message);
    throw new Error(message);
  }
  const canSave =
    !duplicate &&
    !malformed &&
    !(server && draft.execution) &&
    !tierError &&
    !!model &&
    !models.data?.modelLoadError &&
    !!draft.name &&
    !!draft.title.trim();
  async function submit(request: FollowUpRequest) {
    if (!canSave || save.isPending) refuse("Check the worker name, ID, provider and model before saving.");
    let authored;
    try {
      authored = submittedInstructions(request);
    } catch (cause) {
      refuse(cause instanceof Error ? cause.message : unsaved);
    }
    const parsed = definition.safeParse({ ...draft, mentions: undefined, ...authored });
    if (!parsed.success)
      refuse(
        "Check the execution settings, JSON inputs, worker ID and instructions. Use up to 24,000 characters and reusable mentions only.",
      );
    report("");
    await save.mutateAsync(parsed.data);
  }
  const save = useMutation(
    {
      mutationFn: async (value: Definition) => {
        if (projectId) await rpc.call("workers.save", { projectId, expected, definition: value });
        else await rpc.call("library.save", { expected, definition: portable(value) });
      },
      onSuccess: () => {
        if (projectId) refreshProject(projectId);
        else void queries.invalidateQueries({ queryKey: projectKey(null) });
        close();
      },
    },
    queries,
  );
  useDraftChanges((dirty || draft !== original) && !save.isSuccess);
  return (
    <div className="trg-stack fd-form">
      <div className="trg-actions">
        <WorkerIcon {...draft} />
        <h2>{expected ? "Edit worker" : "New worker"}</h2>
      </div>
      {projectId ? (
        <p className="trg-muted">
          Changes apply only to this project. Editing the worker definition detaches it from its library revision.
        </p>
      ) : (
        <p className="trg-muted">
          Available in every project. Projects keep their pinned revision until you update it. Review any references
          before sharing.
        </p>
      )}
      <div className="fd-fields">
        <label>
          Display name
          <input
            required
            maxLength={80}
            value={draft.title}
            onChange={(e) =>
              set({ ...draft, title: e.target.value, ...(!expected && { name: internalName(e.target.value) }) })
            }
          />
        </label>
        <label>
          Worker ID
          <input
            required
            aria-invalid={duplicate || malformed}
            aria-describedby={duplicate || malformed ? id + "-name-error" : undefined}
            maxLength={64}
            disabled={!!expected}
            value={draft.name}
            onChange={(e) => set({ ...draft, name: e.target.value })}
          />
        </label>
      </div>
      {(duplicate || malformed) && (
        <p id={id + "-name-error"} role="alert" className="trg-error">
          {malformed
            ? "Start the worker ID with a lowercase letter, then use lowercase letters, digits and hyphens."
            : "That worker ID is already in the library. Choose a different ID."}
        </p>
      )}
      <label>
        Description
        <textarea
          rows={2}
          placeholder="What should people use this worker for?"
          maxLength={fileLimit}
          value={draft.description ?? ""}
          onChange={(e) => set({ ...draft, description: e.target.value || undefined })}
        />
      </label>
      <AppearanceFields worker={draft} change={set} />
      <Instructions
        initial={original}
        hostId={hostId}
        projectId={projectId}
        providerId={providerId}
        handle={editor}
        dirty={changed}
        onSubmit={submit}
      />
      {issue && !save.error && <Problem message={issue} />}
      <div className="trg-actions" role="group" aria-label="Provider and model">
        <strong>Model</strong>
        <ProviderModelPicker
          {...(projectId && { routing: routing(projectId, hostId) })}
          value={{
            providerId,
            model: h.model,
            reasoningLevel: h.reasoningLevel ?? model?.defaultReasoningEffort ?? "",
          }}
          onChange={({ providerId: type, model, reasoningLevel, serviceTier }) => {
            const unsupported = !!serviceTier && serviceTier !== "default";
            setTierError(unsupported);
            if (!unsupported)
              set((current) => ({ ...current, harness: { type, model, reasoningLevel: reasoningLevel || null } }));
          }}
        />
        {h.reasoningLevel && (
          <Button tone="ghost" onClick={() => set({ ...draft, harness: { ...h, reasoningLevel: null } })}>
            Use default reasoning
          </Button>
        )}
      </div>
      {tierError && <Problem message="Workers use the default service tier. Choose a model with the default tier." />}
      {!h.model && <p className="trg-muted">Choose a provider and model to save this worker.</p>}
      {h.model && models.data && !model && (
        <Problem message={`Saved model ${h.model} is unavailable. Choose another model.`} />
      )}
      <QueryStatus query={models} fallback="Models unavailable. Check provider setup." />
      {models.data?.modelLoadError && <Problem message="Models unavailable. Check provider setup." />}
      {projectId && (
        <Disclosure label="Execution settings" defaultOpen={!!draft.execution}>
          <ExecutionFields
            projectId={projectId}
            defaultHost={defaultHost}
            server={server}
            value={draft.execution}
            onChange={(execution) => set({ ...draft, execution })}
          />
        </Disclosure>
      )}
      {linked && (
        <p>
          Changes to shared settings rewrite this worker’s Markdown and frontmatter in .foundry, including inherited
          settings. Comments and formatting may change.
        </p>
      )}
      {count > 0 && <p role="alert">Saving suspends {count} worker bindings until reviewed.</p>}
      {save.error && <Failure error={save.error} fallback="Could not save worker." />}
      <div className="trg-actions fd-save">
        <Button disabled={save.isPending} onClick={close}>
          Cancel
        </Button>
        <Button
          tone="primary"
          onClick={() => {
            report("");
            // A refused save has already said why. Anything else failed inside the composer.
            void editor.current?.submit().catch(() => report((reason) => reason || unsaved));
          }}
          disabled={save.isPending || !canSave}
        >
          Save worker
        </Button>
      </div>
    </div>
  );
}
