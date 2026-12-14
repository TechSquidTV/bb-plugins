import { Button } from "bb-plugins-ui";
import { ProjectSelect } from "../../shared/project-select";
import { useProjectChoice, type ProjectChoice } from "./project-choice";

export function AgentForm({
  projects,
  initialProject,
  onCancel,
  onCompose,
}: ProjectChoice & {
  onCompose: (id: string) => void;
}) {
  const { projectId, choose } = useProjectChoice(projects, initialProject);
  return (
    <form
      className="trg-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (projectId) onCompose(projectId);
      }}
    >
      <h2>Create with agent</h2>
      <label>
        Project
        <ProjectSelect projects={projects} value={projectId} onChange={choose} />
      </label>
      <p className="trg-muted">Review the prompt in this project’s composer before sending it.</p>
      <div className="trg-actions">
        <Button tone="primary" type="submit" disabled={!projectId}>
          Open composer
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
