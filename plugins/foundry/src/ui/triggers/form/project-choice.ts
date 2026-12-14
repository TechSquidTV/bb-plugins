import { useState } from "react";
import type { Project } from "../../data/queries";

export type ProjectChoice = { projects: Project[]; initialProject: string; onCancel: () => void };

/** The chosen BB project, or none while the choice is not a known project. */
export function useProjectChoice(projects: Project[], initialProject: string) {
  const [choice, choose] = useState(initialProject);
  const project = projects.find(({ id }) => id === choice);
  return { projectId: project?.id ?? "", project, choose };
}
