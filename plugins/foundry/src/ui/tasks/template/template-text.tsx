import { createContext, useContext } from "react";
import type { OutputValues } from "../../../core/outputs";
import type { EventType } from "../../../core/sources";
import { templateSegments, type Segment } from "./segments";
import { variableChoices } from "./variables";

export const TemplateExample = createContext<OutputValues | null>(null);

export function VariableChip({ chip }: { chip: Extract<Segment, { kind: "variable" }> }) {
  return (
    <var className="trg-template-chip" data-variable={chip.key} data-icon={chip.icon} title={chip.title}>
      {chip.label}
    </var>
  );
}

export function TemplateText({ type, value }: { type: EventType; value: string }) {
  const example = useContext(TemplateExample);
  return templateSegments(value, variableChoices(type, example)).map((segment) =>
    segment.kind === "text" ? segment.text : <VariableChip key={segment.start} chip={segment} />,
  );
}
