import { permissionLabels } from "../shared/permissions";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { ProviderModelPicker } from "../bb";
import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Preset } from "../../core/preset";
import type { TaskPlan } from "../../core/tasks";
import type { managementContract } from "../../management-contract";
import { QueryStatus } from "../shared/query-status";
import { queries } from "../data/queries";
export function usePresets(enabled = true) {
  const rpc = useRpc<typeof managementContract>();
  return useQuery(
    {
      enabled,
      queryKey: ["tasks", "presets"],
      queryFn: () => rpc.call("tasks.presets", {}),
    },
    queries,
  );
}
export function pinnedPreset(presets: Preset[] | undefined, agent: TaskPlan["agent"]) {
  return presets?.find((p) => p.id === agent?.id && p.fingerprint === agent.fingerprint);
}
const environmentLabels: Record<Preset["environmentKind"], string> = {
  "project-default": "Project default environment",
  "new-worktree": "New worktree",
};

export function PresetDetails({ projectId, preset }: { projectId: string; preset: Preset }) {
  return (
    <dl className="trg-facts">
      <dt>Model</dt>
      <dd>
        <ProviderModelPicker
          disabled
          allowProviderChange={false}
          routing={{ kind: "project", projectId }}
          value={{
            providerId: preset.providerId,
            model: preset.modelId,
            reasoningLevel: preset.reasoningLevel,
            ...(preset.serviceTier ? { serviceTier: preset.serviceTier } : {}),
          }}
          onChange={() => undefined}
        />
      </dd>
      <dt>Permission</dt>
      <dd>{permissionLabels[preset.permissionMode]}</dd>
      <dt>Environment</dt>
      <dd>{environmentLabels[preset.environmentKind]}</dd>
    </dl>
  );
}

export function PresetPicker({
  projectId,
  presets,
  agent,
  onSelect,
  disabled = false,
  label,
  error,
}: {
  error?: string | undefined;
  projectId: string;
  presets: ReturnType<typeof usePresets>;
  agent: TaskPlan["agent"];
  onSelect: (choice: Preset) => void;
  disabled?: boolean;
  label: string;
}) {
  const errorId = useId();
  const selected = pinnedPreset(presets.data, agent);
  return (
    <>
      <QueryStatus query={presets} loading="Loading presets…" fallback="Could not load presets." />
      {presets.isSuccess &&
        (presets.data.length === 0 ? (
          <p>No Tasks presets are available. Create one in Tasks.</p>
        ) : (
          <label>
            {label}
            <select
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              value={selected?.id ?? ""}
              disabled={disabled}
              onChange={(event) => {
                const choice = presets.data.find((p) => p.id === event.target.value);
                if (choice) onSelect(choice);
              }}
            >
              <option value="" disabled>
                Choose a preset
              </option>
              {presets.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name || p.id}
                </option>
              ))}
            </select>
          </label>
        ))}
      {error && (
        <p className="trg-error" role="alert" data-field-error tabIndex={-1} id={errorId}>
          {error}
        </p>
      )}
      {agent?.id && presets.isSuccess && !selected && <p role="alert">Preset changed or removed. Choose again.</p>}
      {selected && <PresetDetails projectId={projectId} preset={selected} />}
    </>
  );
}
