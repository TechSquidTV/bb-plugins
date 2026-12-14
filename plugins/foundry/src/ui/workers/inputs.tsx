import { z } from "zod";
import { useState } from "react";
import { Button } from "bb-plugins-ui";
import "./workers.css";

const field = z.object({
  type: z.enum(["boolean", "string", "number", "integer"]),
  title: z.string().optional(),
  description: z.string().optional(),
  enum: z.array(z.string().min(1)).optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  maxLength: z.int().positive().optional(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
});
const form = z.object({
  type: z.literal("object"),
  properties: z.record(z.string(), field),
  required: z.array(z.string()).optional(),
});
const values = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));
function parse(text: string | undefined) {
  try {
    return values.safeParse(JSON.parse(text ?? "{}")).data;
  } catch {
    return undefined;
  }
}

export function Inputs({
  schema,
  label,
  value,
  onChange,
  required,
}: {
  schema: z.infer<ReturnType<typeof z.json>>;
  label: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  required: boolean;
}) {
  const [raw, setRaw] = useState(false);
  const settings = form.safeParse(schema).data;
  const data = parse(value);
  const fields =
    settings && data && Object.keys(data).every((key) => Object.hasOwn(settings.properties, key))
      ? Object.entries(settings.properties)
      : [];
  function update(key: string, next: string | number | boolean | undefined) {
    const edited = { ...data, [key]: next };
    if (next === undefined) delete edited[key];
    onChange(Object.keys(edited).length ? JSON.stringify(edited) : undefined);
  }
  return (
    <section className="trg-stack fd-form">
      <div className="trg-actions">
        <strong>
          {label} inputs{required ? " (required)" : ""}
        </strong>
        {!!fields.length && (
          <Button tone="ghost" onClick={() => setRaw(!raw)}>
            {raw ? "Show fields" : "Edit JSON"}
          </Button>
        )}
      </div>
      {raw || !fields.length ? (
        <textarea
          aria-label={label + " inputs (JSON)"}
          rows={3}
          maxLength={8192}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      ) : (
        <div className="fd-fields">
          {fields.map(([key, f]) => {
            const current = String(data?.[key] ?? "");
            const choices = f.enum ?? (f.type === "boolean" ? ["true", "false"] : null);
            const placeholder = f.default === undefined ? "Use provider default" : String(f.default);
            return (
              <label key={key}>
                {f.title || key}
                {settings?.required?.includes(key) ? " (required)" : ""}
                {choices ? (
                  <select
                    value={current}
                    onChange={(e) =>
                      update(
                        key,
                        e.target.value === ""
                          ? undefined
                          : f.type === "boolean"
                            ? e.target.value === "true"
                            : e.target.value,
                      )
                    }
                  >
                    <option value="">{placeholder}</option>
                    {choices.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={f.type === "string" ? "text" : "number"}
                    value={current}
                    placeholder={placeholder}
                    min={f.minimum}
                    max={f.maximum}
                    step={f.type === "integer" ? 1 : "any"}
                    maxLength={f.maxLength}
                    onChange={(e) =>
                      update(
                        key,
                        e.target.value === ""
                          ? undefined
                          : f.type === "string"
                            ? e.target.value
                            : e.target.valueAsNumber,
                      )
                    }
                  />
                )}
                {f.description && <small>{f.description}</small>}
              </label>
            );
          })}
        </div>
      )}
      <small>Saved in BB. Use credential references only. Never enter secrets.</small>
    </section>
  );
}
