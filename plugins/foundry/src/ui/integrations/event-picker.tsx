import { useState } from "react";
import { rankedSources, type EventType } from "../../core/sources";
import { Button } from "bb-plugins-ui";
import { Dialog } from "bb-plugins-ui";
import type { Access } from "./access";
import { Directory } from "./directory";
import { builtIn, integrations, type Integration } from "./registry";

export function EventPicker({
  access,
  type,
  onType,
  errorId,
}: {
  access: Access;
  errorId?: string | undefined;
  type: EventType | "";
  onType: (next: EventType) => void;
}) {
  const [browsing, browse] = useState(false);
  const [selected, select] = useState<Integration>();
  const close = () => {
    browse(false);
    select(undefined);
  };
  return (
    <>
      <label className="trg-clause-control">
        <span className="trg-sr">Source</span>
        <select
          aria-invalid={!!errorId}
          aria-describedby={errorId}
          value={type}
          onChange={(event) => {
            const next = rankedSources.find((source) => source.type === event.target.value);
            if (next) onType(next.type);
          }}
        >
          <option value="" disabled>
            Choose an event
          </option>
          <optgroup label="Built in">
            {builtIn.map((source) => (
              <option key={source.type} value={source.type}>
                {source.title}
              </option>
            ))}
          </optgroup>
          {integrations.map((item) => {
            const options = item.sources.filter((source) => source.type === type || access.granted(source.type));
            return (
              options.length > 0 && (
                <optgroup key={item.id} label={item.name}>
                  {options.map((source) => (
                    <option key={source.type} value={source.type}>
                      {source.title}
                    </option>
                  ))}
                </optgroup>
              )
            );
          })}
        </select>
      </label>
      <Button tone="ghost" onClick={() => browse(true)}>
        Browse integrations
      </Button>
      {browsing && (
        <Dialog className="trg-event-browser" title={selected?.name ?? "Browse integrations"} onClose={close}>
          {selected ? (
            <>
              <p className="trg-muted">Choose an event. You can finish setup in the trigger editor.</p>
              {selected.sources.map((source) => (
                <Button
                  key={source.type}
                  onClick={() => {
                    close();
                    if (source.type !== type) onType(source.type);
                  }}
                >
                  {source.title}
                </Button>
              ))}
              <Button tone="ghost" onClick={() => select(undefined)}>
                Back to Integrations
              </Button>
            </>
          ) : (
            <Directory access={access} onOpen={select} choosing />
          )}
          <div className="trg-actions">
            <Button onClick={close}>Cancel</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
