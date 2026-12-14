import { SourceCode } from "../bb";
import { useState } from "react";
import type { Files } from "../../factory/contract";
import { Button } from "bb-plugins-ui";
import { IconLabel } from "../shared/icon";
import "./workers.css";

export function FactoryFiles({ files }: { files: Files }) {
  const [path, select] = useState("factory.yaml");
  const content = files[path];
  return (
    <div className="fd-files">
      <div role="group" aria-label="Factory files" className="fd-file-list">
        {Object.keys(files).map((file) => (
          <Button key={file} tone="ghost" aria-pressed={path === file} onClick={() => select(file)}>
            <IconLabel name="FileText">
              <span>{file}</span>
            </IconLabel>
          </Button>
        ))}
      </div>
      <div className="fd-source" key={path}>
        {content !== undefined && <SourceCode className="fd-code" path={path} content={content} overflow="wrap" />}
      </div>
    </div>
  );
}
