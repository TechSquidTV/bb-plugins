import { useRpc } from "@get-bb/plugin-sdk/app";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { managementContract } from "../../management-contract";
import type { FeedFilter } from "../../core/views";
import { projectKey, queries } from "../data/queries";
import { useFeedPages } from "./feed";
import { Button } from "bb-plugins-ui";
import { IconLabel } from "../shared/icon";
import "./activity.css";

/** Only announce increases observed during this panel visit. A new scope starts a fresh baseline. */
export function ReviewTab({
  projectId,
  feedFilter,
  onOpen,
  onReview,
}: {
  projectId: string | null;
  feedFilter: FeedFilter | undefined;
  onOpen: () => void;
  onReview: () => void;
}) {
  const rpc = useRpc<typeof managementContract>();
  const active = Boolean(feedFilter);
  // Observe the same page as the banner without scheduling another request.
  const { feed, head: page } = useFeedPages(feedFilter ?? { projectId, outcome: "all" }, false);
  const count = useQuery(
    {
      enabled: !active,
      queryKey: [...projectKey(projectId), "pending"],
      queryFn: () => rpc.call("feed.pending", { projectId }),
    },
    queries,
  );
  const pending = active ? page?.projectPending : count.data?.pending;
  const fetching = active ? feed.isFetching : count.isFetching;
  const [alerts, enable] = useState(false);
  const [notice, show] = useState(false);
  const previous = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (pending === undefined || fetching) return;
    if (active || !pending || !alerts) show(false);
    else if (previous.current !== undefined && pending > previous.current) show(true);
    previous.current = pending;
  }, [pending, fetching, active, alerts]);
  const title = alerts ? "Mute review alerts in this panel" : "Show new review alerts while Foundry is open";
  return (
    <>
      <button
        type="button"
        aria-label="Activity feed"
        aria-description={pending ? pending + " awaiting review" : undefined}
        aria-current={active ? "page" : undefined}
        onClick={onOpen}
      >
        Activity{" "}
        {pending ? (
          <span className="trg-count" title={pending + " awaiting review"}>
            {pending}
          </span>
        ) : null}
      </button>
      <button
        type="button"
        className="trg-alert-toggle"
        title={title}
        aria-label={title}
        aria-pressed={alerts}
        onClick={() => enable(!alerts)}
      >
        <IconLabel name="BellDot">
          <span className="trg-sr">{title}</span>
        </IconLabel>
      </button>
      {notice && !active && alerts && Boolean(pending) && (
        <div className="trg-review-notice">
          <span role="status">{pending} awaiting review</span>
          <Button onClick={onReview}>Review</Button>
          <Button tone="ghost" onClick={() => show(false)} aria-label="Close notice">
            <IconLabel name="X">{null}</IconLabel>
          </Button>
        </div>
      )}
    </>
  );
}
