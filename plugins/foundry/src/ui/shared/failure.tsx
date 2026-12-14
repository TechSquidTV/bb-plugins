import { Failure as Feedback } from "bb-plugins-ui";
import { errors, isErrorCode } from "../../core/errors";
import "./shared.css";

export function isConflict(error: Error | null) {
  return error?.message === "revision_conflict" || error?.message === "grants_changed";
}

/** A problem stated in the UI's own words, such as input that cannot be saved. */
export function Problem({ message }: { message: string }) {
  return <Feedback message={message} />;
}

/** A failed call, with the shared message for an expected error code and `fallback` for any other. */
export function Failure({ error, fallback, retry }: { error: Error; fallback: string; retry?: () => void }) {
  return <Feedback message={isErrorCode(error.message) ? errors[error.message].message : fallback} retry={retry} />;
}
