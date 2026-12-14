import { useLayoutEffect, useRef, useState } from "react";
import { Confirm } from "../shared/dialog";

/** Reports whether a setup form holds input that closing would lose. Read when closing, so it can see an uncontrolled secret. */
export type Unsaved = { current: () => boolean };

const clean = () => false;

/** Registers a form's unsaved check for as long as the form is mounted. */
export function useUnsaved(unsaved: Unsaved, check: () => boolean) {
  useLayoutEffect(() => {
    unsaved.current = check;
    return () => {
      unsaved.current = clean;
    };
  });
}

/**
 * Asks before webhook setup is discarded. `leave` closes at once when nothing was entered. A dialog
 * shares its `unsaved` with the form inside it, so Escape and the form's Cancel ask the same question.
 */
export function useDiscard(onDiscard: () => void, shared?: Unsaved) {
  const own = useRef(clean);
  const unsaved = shared ?? own;
  const [asking, setAsking] = useState(false);
  return {
    unsaved,
    leave: () => {
      if (unsaved.current()) setAsking(true);
      else onDiscard();
    },
    confirm: asking && (
      <Confirm
        title="Discard webhook setup?"
        label="Discard"
        cancelLabel="Keep editing"
        danger
        pending={false}
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onDiscard();
        }}
      >
        <p>What you entered is lost, including a secret that was not saved.</p>
      </Confirm>
    ),
  };
}
