import type { Trigger } from "../../../core/model";
import type { ConfigValues, EventType } from "../../../core/sources";
import type { Hook } from "../../../core/webhooks";
import type { Result } from "../../data/queries";
import { CopyId } from "../../shared/copy";
import { conditionText } from "../source";

type Subscription = NonNullable<Result<"manage.detail">>["subscriptions"][number];

/** What saving an edit changes: the revision, conditions, webhook and grants that will be suspended. */
export function RevisionPreview({
  trigger,
  type,
  config,
  webhookId,
  hooks,
  affected,
}: {
  trigger: Trigger;
  type: EventType;
  config: ConfigValues;
  webhookId: string | undefined;
  hooks: readonly Hook[] | undefined;
  affected: Subscription[];
}) {
  const hookName = (hookId: string | undefined) =>
    (hookId && hooks?.find((hook) => hook.id === hookId)?.settings.label) || "None";
  return (
    <section className="trg-card trg-stack" aria-label="Revision preview">
      <strong>
        Revision {trigger.revision} → {trigger.revision + 1}
      </strong>
      <p>
        {conditionText(trigger)} → {conditionText({ type, config })}
      </p>
      {(trigger.webhookId ?? "") !== (webhookId ?? "") && (
        <p>
          Webhook: {hookName(trigger.webhookId)} → {hookName(webhookId)}
        </p>
      )}
      <p>The new revision starts disabled.</p>
      {affected.length > 0 && (
        <>
          <p>Grants tied to this revision will be suspended:</p>
          <ul className="trg-id-list">
            {affected.map(({ pluginId, subscriptionId }) => (
              <li key={subscriptionId}>
                <CopyId value={pluginId} label="Plugin ID" />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
