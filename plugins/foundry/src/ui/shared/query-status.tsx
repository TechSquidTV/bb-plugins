import type { FetchStatus } from "@tanstack/react-query";
import { Failure } from "./failure";
import "./shared.css";

type Loadable = {
  error: Error | null;
  isPending: boolean;
  fetchStatus: FetchStatus;
  refetch: () => Promise<unknown>;
};

/**
 * A query's loading note while its first result is on the way, or its failure with Retry.
 * A disabled query that never started shows nothing.
 */
export function QueryStatus({
  query,
  loading,
  fallback,
  className = "trg-muted",
  retry,
}: {
  query: Loadable;
  /** Omit when the surrounding control shows its own progress. */
  loading?: string;
  fallback: string;
  className?: string;
  /** Replaces the default refetch, such as retrying only the failed page. */
  retry?: () => void;
}) {
  if (query.error)
    return (
      <Failure
        error={query.error}
        fallback={fallback}
        retry={
          retry ??
          (() => {
            void query.refetch();
          })
        }
      />
    );
  if (loading && query.isPending && query.fetchStatus !== "idle")
    return (
      <p role="status" className={className}>
        {loading}
      </p>
    );
  return null;
}
