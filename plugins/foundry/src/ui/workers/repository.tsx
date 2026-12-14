import { Configuration } from "./configuration";
import { useMutation } from "@tanstack/react-query";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { FileLink } from "../bb";
import type { managementContract } from "../../management-contract";
import { queries, refreshProject } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { Failure } from "../shared/failure";
import "./workers.css";
export function Repository({ projectId, close }: { projectId: string; close: () => void }) {
  const rpc = useRpc<typeof managementContract>();
  const review = useMutation(
    {
      mutationFn: (approval?: string) => rpc.call("factory.sync", { projectId, ...(approval && { approval }) }),
      onSuccess: (_, approval) => {
        if (approval) refreshProject(projectId);
      },
    },
    queries,
  );
  return (
    <div className="trg-stack fd-form">
      <p>
        Review the worker files in .foundry on the project’s default machine. Linking makes these files authoritative.
        Future edits in BB write to this directory.
      </p>
      <div>
        <Button disabled={review.isPending} onClick={() => review.mutate(undefined)}>
          Preview repository
        </Button>
      </div>
      {review.error && (
        <Failure
          error={review.error}
          fallback="Could not read the worker tree. Check the project source and .foundry directory."
        />
      )}
      {review.data &&
        (review.variables ? (
          <p role="status">Repository revisions approved.</p>
        ) : (
          <>
            <strong>{review.data.root}</strong>
            <div className="fd-files-live">
              {Object.entries(review.data.targets).map(([path, target]) => (
                <FileLink onClick={close} key={path} target={{ kind: "host", ...target }}>
                  {path}
                </FileLink>
              ))}
            </div>
            {review.data.changes.map((w) => (
              <div key={w.name}>
                <strong>{w.title}</strong>
                <Configuration worker={w} />
                <pre>{w.instructions}</pre>
              </div>
            ))}
            <p>{review.data.changes.length} changes. Review and approve trigger bindings again for updated workers.</p>
            <div>
              <Button onClick={() => review.mutate(review.data.token)}>Approve and link</Button>
            </div>
          </>
        ))}
    </div>
  );
}
