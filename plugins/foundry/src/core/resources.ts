import { z } from "zod";
import { label } from "./schema";
import { externalSources, sourceOf, type ExternalType } from "./sources";

/** The saved resource list a source uses. Sources that share resources share one list. */
export function resourceKind(type: ExternalType) {
  return sourceOf(type).webhook.directory;
}
/** The source types that use a saved resource list. */
export function resourceSources(kind: ExternalType): ExternalType[] {
  return externalSources.flatMap(({ type, webhook }) => (webhook.directory === kind ? [type] : []));
}
/** The config fields that identify one resource of each external source. */
export function resourceConfig(type: ExternalType) {
  return sourceOf(type).webhook.resource;
}

/** A saved resource: a display label and the config fields that identify it. */
export const savedResource = z.strictObject({
  label: label(80),
  config: z.record(z.string(), z.string()),
});
