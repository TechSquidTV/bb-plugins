import { Button } from "bb-plugins-ui";
import { workerColors, workerIcons, type Definition } from "../../factory/contract";
import { Icon } from "../bb";
import { Disclosure } from "../shared/disclosure";
import "./workers.css";

type Appearance = Pick<Definition, "icon" | "color">;
const defaults = { icon: "Bot", color: "blue" } satisfies Appearance;
export function WorkerIcon({ icon = defaults.icon, color = defaults.color }: Appearance) {
  return (
    <span className="fd-avatar" data-color={color} aria-hidden>
      <Icon name={icon} />
    </span>
  );
}

export function AppearanceFields({ worker, change }: { worker: Definition; change: (next: Definition) => void }) {
  return (
    <Disclosure label="Icon and color">
      <div className="trg-stack fd-form">
        <div className="trg-actions fd-choices" role="group" aria-label="Worker icon">
          {workerIcons.options.map((icon) => (
            <Button
              key={icon}
              aria-label={icon}
              title={icon}
              aria-pressed={(worker.icon ?? defaults.icon) === icon}
              onClick={() => change({ ...worker, icon })}
            >
              <Icon name={icon} className="trg-icon" aria-hidden />
            </Button>
          ))}
        </div>
        <div className="trg-actions fd-choices" role="group" aria-label="Worker color">
          {workerColors.options.map((color) => (
            <Button
              key={color}
              aria-label={color}
              title={color}
              aria-pressed={(worker.color ?? defaults.color) === color}
              onClick={() => change({ ...worker, color })}
            >
              <span className="fd-swatch" data-color={color} />
            </Button>
          ))}
        </div>
      </div>
    </Disclosure>
  );
}
