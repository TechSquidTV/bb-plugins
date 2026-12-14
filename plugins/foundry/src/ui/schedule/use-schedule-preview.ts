import { useRpc } from "@get-bb/plugin-sdk/app";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { managementContract } from "../../management-contract";
import { queries } from "../data/queries";
import type { FormValues } from "../triggers/source";

/** Quiet period after the last edit before one preview request is sent. */
export const previewDelay = 400;

type Settled = { id: number; cron: string; timeZone: string };
let previewSequence = 0;

export type SchedulePreviewResult = {
  /** Five UTC instants for exactly the current input, or undefined while stale, pending or failed. */
  data: string[] | undefined;
  error: Error | null;
  state: "idle" | "waiting" | "loading" | "ready" | "error";
  retry: () => void;
};

/**
 * Previews the schedule as typed. Every change clears the preview at once and
 * sends one `manage.nextRuns` request after `previewDelay` without further
 * edits. Each settled input gets a new request, so reverting to an earlier
 * value never shows an earlier result. Nothing polls or retries on its own.
 */
export function useSchedulePreview(values: FormValues, enabled: boolean): SchedulePreviewResult {
  const rpc = useRpc<typeof managementContract>();
  const cron = values["cron"]?.trim() ?? "";
  const timeZone = values["timeZone"]?.trim() ?? "";
  const ready = enabled && cron !== "" && timeZone !== "";
  const [settled, setSettled] = useState<Settled | null>(null);

  useEffect(() => {
    setSettled(null);
    if (!ready) return;
    const timer = setTimeout(() => setSettled({ id: ++previewSequence, cron, timeZone }), previewDelay);
    return () => clearTimeout(timer);
  }, [ready, cron, timeZone]);

  const current = ready && settled?.cron === cron && settled.timeZone === timeZone ? settled : null;
  const query = useQuery(
    {
      queryKey: ["nextRuns", current?.id ?? 0, current?.cron ?? "", current?.timeZone ?? ""],
      enabled: current !== null,
      gcTime: 0,
      staleTime: Infinity,
      retry: false,
      refetchOnMount: false,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
      queryFn: () => rpc.call("manage.nextRuns", { cron: current?.cron ?? "", timeZone: current?.timeZone ?? "" }),
    },
    queries,
  );

  const data = current ? query.data : undefined;
  const error = current ? query.error : null;
  const state = !ready
    ? "idle"
    : !current
      ? "waiting"
      : data
        ? "ready"
        : query.isFetching
          ? "loading"
          : error
            ? "error"
            : "loading";
  return {
    data,
    error: state === "loading" ? null : error,
    state,
    retry: () => {
      void query.refetch();
    },
  };
}
