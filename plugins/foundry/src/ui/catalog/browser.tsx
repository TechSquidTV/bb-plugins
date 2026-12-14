import { templates } from "../../factory/contract";
import { useLayoutEffect, useRef } from "react";
import type { CatalogEntry } from "../../core/catalog";
import { integrationsPath, type usePanelRoute } from "../data/routes";
import { useAccess } from "../integrations/access";
import { Directory, IntegrationDetail } from "../integrations/directory";
import { integrations } from "../integrations/registry";
import { Button } from "bb-plugins-ui";
import { IconLabel } from "../shared/icon";
import { ProjectSelect } from "../shared/project-select";
import { QueryStatus } from "../shared/query-status";
import { Catalog } from "./catalog";

export function CatalogBrowser({
  state,
  onUse,
}: {
  state: ReturnType<typeof usePanelRoute>;
  onUse: (entry: CatalogEntry) => void;
}) {
  const { route, open, projects, defaultProject, catalogPath } = state;
  const browsing = route?.kind === "integrations";
  const detail = browsing ? integrations.find((item) => item.id === route.provider) : undefined;
  const projectId = defaultProject?.id ?? "";
  const active = browsing || (route?.kind === "catalog" && !route.pin);
  const access = useAccess(projectId, {
    webhooks: active && detail?.id !== "tasks",
    tasks: active && (!detail || detail.id === "tasks"),
  });
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef(detail?.id);
  useLayoutEffect(() => {
    if (detail) back.current?.focus();
    else if (previous.current && browsing)
      list.current?.querySelector<HTMLButtonElement>(`[data-integration="${previous.current}"]`)?.focus();
    previous.current = detail?.id;
  }, [detail, browsing]);
  return (
    <div className="trg-catalog">
      <div className="trg-integration-line">
        {detail ? (
          <Button tone="ghost" ref={back} onClick={() => open(integrationsPath(projectId))}>
            <IconLabel name="ArrowLeft">Back to Integrations</IconLabel>
          </Button>
        ) : (
          <div role="group" aria-label="Catalog sections" className="trg-segmented">
            <Button tone="ghost" aria-pressed={!browsing} onClick={() => open(catalogPath)}>
              Templates
            </Button>
            <Button tone="ghost" aria-pressed={browsing} onClick={() => open(integrationsPath(projectId))}>
              Integrations
            </Button>
          </div>
        )}
        {projects.data && (
          <div className="trg-catalog-project">
            <span>Project</span>
            <ProjectSelect
              label="Project"
              projects={projects.data}
              value={projectId}
              onChange={(id) => open(browsing ? integrationsPath(id, detail?.id) : id + "/catalog")}
            />
          </div>
        )}
      </div>
      {!projects.data && <QueryStatus query={projects} fallback="Could not load BB projects." />}
      {route?.projectId && projects.data && !defaultProject && (
        <p role="alert">This BB project is unavailable. Select another project.</p>
      )}
      {browsing ? (
        <>
          <div ref={list} className="trg-browser" hidden={Boolean(detail)}>
            <Directory access={access} onOpen={(item) => open(integrationsPath(projectId, item.id))} />
          </div>
          {detail && (
            <IntegrationDetail
              key={JSON.stringify([detail.id, projectId])}
              item={detail}
              access={access}
              project={defaultProject}
              projects={projects.data ?? []}
              onUse={onUse}
            />
          )}
        </>
      ) : (
        <>
          <div className="trg-actions">
            <strong>Workers</strong>
            {templates.map((t) => (
              <Button key={t.name} onClick={() => open("library/" + t.name)}>
                Add {t.title}
              </Button>
            ))}
          </div>
          <Catalog onUse={onUse} access={access} />
        </>
      )}
    </div>
  );
}
