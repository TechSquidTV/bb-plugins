import { Confirm as BaseConfirm } from "bb-plugins-ui";
import type { ComponentProps } from "react";
import { Failure } from "./failure";

/** The shared confirmation dialog, reporting a failed action with Foundry's message for its error code. */
export function Confirm({
  error,
  ...props
}: Omit<ComponentProps<typeof BaseConfirm>, "failure"> & { error?: Error | null }) {
  return (
    <BaseConfirm {...props} failure={error && <Failure error={error} fallback="The change could not be saved." />} />
  );
}
