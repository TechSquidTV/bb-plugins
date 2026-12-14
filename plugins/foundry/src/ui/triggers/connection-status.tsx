import { Button } from "bb-plugins-ui";
import { ConnectionHealth, type Webhook } from "../webhooks/health";
import { useContext } from "react";
import { integrationsPath } from "../data/routes";
import { DraftChanges } from "./draft-navigation";

/** A webhook's delivery health with a link to its integration that keeps any open draft. */
export function ConnectionStatus({
  webhook,
  id,
  projectId,
}: {
  projectId: string;
  id?: string | undefined;
  webhook: Webhook;
}) {
  const guard = useContext(DraftChanges);
  return (
    <div className="trg-actions">
      <ConnectionHealth webhook={webhook} id={id} />
      {guard && <Button onClick={() => guard.visit(integrationsPath(projectId, webhook))}>Manage integration</Button>}
    </div>
  );
}
