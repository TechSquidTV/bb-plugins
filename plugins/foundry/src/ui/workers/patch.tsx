import { Diff, SourceCode } from "../bb";
import { useState } from "react";
import { Button } from "bb-plugins-ui";
import "./workers.css";

// Only split at Git file boundaries. Always keep the original bytes available for review.
export function Patch({ patch }: { patch: string }) {
  const [mode, select] = useState<"unified" | "split" | "raw">("unified");
  return (
    <div className="fd-patch">
      <div className="trg-actions fd-leading">
        {(["unified", "split", "raw"] as const).map((m) => (
          <Button key={m} aria-pressed={mode === m} onClick={() => select(m)}>
            <span className="fd-cap">{m}</span>
          </Button>
        ))}
      </div>
      {mode === "raw" ? (
        <SourceCode path="changes.diff" content={patch} overflow="wrap" />
      ) : (
        patch.split(/(?=^diff --git )/m).map((file, i) => {
          const path = /^\+\+\+ b\/(.+)$/m.exec(file)?.[1] ?? /^--- a\/(.+)$/m.exec(file)?.[1];
          return path ? (
            <div key={i}>
              <strong>{path}</strong>
              <Diff path={path} patch={file} view={mode} overflow="wrap" />
            </div>
          ) : (
            <SourceCode key={i} path="changes.diff" content={file} overflow="wrap" />
          );
        })
      )}
    </div>
  );
}
