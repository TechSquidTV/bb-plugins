import type { Unmapped } from "../../../core/webhooks";
import type { OutputValues } from "../../../core/outputs";
import type { EventType } from "../../../core/sources";
import { outputText, templateVariables, variableToken, type TemplateVariable } from "../../../core/variables";

/** A template variable with its value from the example event, when one is known. */
export type VariableChoice = TemplateVariable & { example?: string };

export function variableChoices(
  type: EventType,
  example?: OutputValues | null,
  unavailable?: Unmapped,
): VariableChoice[] {
  const fields = example && outputText(example);
  return templateVariables(type, unavailable).map((variable) => {
    const value = fields?.get(variable.key);
    return value === undefined ? variable : { ...variable, example: value };
  });
}

export function tooltip(variable: VariableChoice) {
  const { key, type, example } = variable;
  const detail =
    variable.type === "Enum"
      ? variable.choices.join(", ")
      : variable.type === "Object"
        ? variable.semantic
        : variable.type === "List"
          ? variable.items
          : "";
  return [variableToken(key), type, detail, example && "Example: " + example].filter(Boolean).join("\n");
}

export const glyph = {
  String: "T",
  Number: "#",
  Boolean: "◐",
  DateTime: "◷",
  Enum: "≡",
  Object: "◇",
  List: "☷",
  Invalid: "!",
};

export function matchesVariable({ key, label }: VariableChoice, term: string) {
  return key.toLowerCase().includes(term) || label.toLowerCase().includes(term);
}
