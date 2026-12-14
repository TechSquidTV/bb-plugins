import { experimental_BbHttpError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { TriggerError } from "./core/errors";
import { id } from "./core/schema";

/** Resolve a BB project without treating transient SDK failures as missing projects. */
export async function requireProject(bb: BbPluginApi, projectId: string, signal?: AbortSignal) {
  if (!id.safeParse(projectId).success) throw new TriggerError("project_not_found");
  try {
    return await bb.sdk.projects.get({ projectId, ...(signal && { signal }) });
  } catch (error) {
    if (error instanceof experimental_BbHttpError && error.status === 404) throw new TriggerError("project_not_found");
    throw error;
  }
}
