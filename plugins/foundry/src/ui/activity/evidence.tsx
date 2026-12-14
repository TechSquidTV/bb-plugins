import type { Comparison } from "../../core/match";
import { sourceOf, type EventType } from "../../core/sources";
import type { ActivityItem } from "../../core/views";
import "./activity.css";

export const reasons: Record<ActivityItem["reason"], string> = {
  matched: "Conditions matched",
  mismatch: "A condition did not match",
  paused: "All projects were paused",
  disabled: "Trigger was disabled",
};

/** Each condition with its expected and recorded value. */
export function Comparisons({ type, compared }: { type: EventType; compared: Comparison[] }) {
  const labels = new Map(Object.entries(sourceOf(type).fields).map(([name, { label }]) => [name, label]));
  return (
    <table className="trg-compare">
      <thead>
        <tr>
          <th scope="col">Condition</th>
          <th scope="col">Expected</th>
          <th scope="col">Actual</th>
        </tr>
      </thead>
      <tbody>
        {compared.map(({ field, expected, actual }) => (
          <tr key={field} data-match={expected === null || expected === actual}>
            <th scope="row">{labels.get(field) ?? field}</th>
            <td>{expected ?? "Any"}</td>
            <td>{actual}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
