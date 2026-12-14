import type { ReactNode } from "react";
import { Button } from "./button";

/** A failure announced to screen readers, with Retry when the action can be repeated. */
export function Failure({ message, retry }: { message: ReactNode; retry?: (() => void) | undefined }) {
  return (
    <div className="bbui-feedback">
      <p role="alert">{message}</p>
      {retry && <Button onClick={retry}>Retry</Button>}
    </div>
  );
}
