import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { Confirm } from "../shared/dialog";
import { keepDraft } from "../shared/settings-handoff";
import { panelPath } from "../data/routes";

export const DraftChanges = createContext<{ report: () => () => void; visit: (path: string) => void } | null>(null);

export function useDraftChanges(dirty: boolean) {
  const report = useContext(DraftChanges)?.report;
  useLayoutEffect(() => {
    if (dirty) return report?.();
  }, [report, dirty]);
}

/** Keep the editor mounted while a BB Back/Forward transition within this panel is undecided. */
export function useDraftNavigation(subPath: string) {
  const navigate = useBbNavigate();
  const [editing, setEditing] = useState<string | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const path = editing ?? subPath;
  const changedByHost = path !== subPath;
  // More than one form can be open in a provider detail (e.g. a label and a credential).
  const editors = useRef(0);
  const report = useCallback(() => {
    editors.current++;
    setEditing(path);
    return () => {
      if (--editors.current === 0) setEditing(null);
    };
  }, [path]);

  function intercept(next: string) {
    if (editing === null) return false;
    if (next !== editing) setDestination(next);
    return true;
  }

  function stay() {
    setDestination(null);
    // Restore the draft as a new entry so Back can still reach the previous view.
    if (changedByHost) navigate.toPluginPanel(panelPath, { subPath: path });
  }

  function leave() {
    setEditing(null);
    setDestination(null);
    if (!changedByHost && destination !== null) navigate.toPluginPanel(panelPath, { subPath: destination });
  }

  const dialog = (changedByHost || destination !== null) && (
    <Confirm
      title="Discard unsaved changes?"
      label="Discard changes"
      cancelLabel="Keep editing"
      danger
      pending={false}
      onClose={stay}
      onConfirm={leave}
    >
      <p>Leaving will discard your unsaved edits.</p>
    </Confirm>
  );
  function visit(next: string) {
    keepDraft();
    setEditing(null);
    navigate.toPluginPanel(panelPath, { subPath: next });
  }
  return { path, report, visit, intercept, dialog };
}
