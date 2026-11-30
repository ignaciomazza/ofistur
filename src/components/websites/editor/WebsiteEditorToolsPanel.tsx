"use client";
import { WEBSITE_REGION_LABELS } from "@/lib/websites/regions";
import { WEBSITE_SECTIONS } from "@/lib/websites/sections";
import { WebsiteIconButton } from "../WebsiteControls";
import styles from "../WebsiteEditor.module.css";
import { WebsiteIcon } from "../WebsiteIcon";
import { WebsiteField } from "../WebsiteInspector";
import { WebsitePagesPanel } from "../WebsitePagesPanel";
import { WebsiteSelect } from "../WebsiteSelect";
import { WebsiteStructure } from "../WebsiteStructure";
import type { ReadyWebsiteEditorSession } from "./useWebsiteEditorSession";
import type { WebsiteEditorWorkspace } from "./useWebsiteEditorWorkspace";
import type { WebsiteElementActions } from "./useWebsiteElementActions";

type Props = Pick<
  ReadyWebsiteEditorSession,
  | "document"
  | "page"
  | "site"
  | "selected"
  | "region"
  | "setRegion"
  | "setSelectedId"
  | "setPageId"
  | "regionElements"
  | "busy"
  | "run"
  | "mutate"
> &
  Pick<
    WebsiteEditorWorkspace,
    "mobile" | "panel" | "setPanel" | "mobilePanel" | "setMobilePanel"
  > &
  Pick<WebsiteElementActions, "add" | "addSection" | "openSiteSettings">;
export function WebsiteEditorToolsPanel({
  document,
  page,
  site,
  selected,
  region,
  setRegion,
  setSelectedId,
  setPageId,
  regionElements,
  busy,
  run,
  mutate,
  mobile,
  panel,
  setPanel,
  mobilePanel,
  setMobilePanel,
  add,
  addSection,
  openSiteSettings,
}: Props) {
  return (
    <aside
      className={`${styles.left} ${mobilePanel === "left" ? styles.panelVisible : ""}`}
      data-website-panel="left"
      aria-label="Panel del editor"
      role={mobilePanel === "left" ? "dialog" : undefined}
      aria-modal={mobilePanel === "left" || undefined}
    >
      <div className={styles.drawerClose}>
        <span>Herramientas</span>
        <button
          type="button"
          className={styles.iconButton}
          data-panel-close
          aria-label="Cerrar herramientas"
          onClick={() => setMobilePanel(null)}
        >
          <WebsiteIcon name="close" />
        </button>
      </div>
      <nav className={styles.panelTabs} aria-label="Herramientas del editor">
        {(
          [
            ["structure", "layers", "Estructura"],
            ["insert", "plus", "Agregar elementos"],
            ["pages", "pages", "Páginas"],
            ["history", "history", "Historial de versiones"],
          ] as const
        ).map(([key, icon, label]) => (
          <WebsiteIconButton
            key={key}
            icon={icon}
            label={label}
            aria-pressed={panel === key}
            onClick={() => setPanel(key)}
          />
        ))}
      </nav>
      <div className={styles.panelBody}>
        <div
          className={styles.regionTabs}
          role="group"
          aria-label="Parte del sitio"
        >
          {(["header", "page", "footer"] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-label={
                value === "page"
                  ? "Contenido de la página"
                  : `${WEBSITE_REGION_LABELS[value]} ${value === "header" ? "compartida" : "compartido"}`
              }
              aria-pressed={region === value}
              disabled={busy}
              onClick={() => {
                setRegion(value);
                setSelectedId(null);
              }}
            >
              <WebsiteIcon
                name={
                  value === "header"
                    ? "up"
                    : value === "footer"
                      ? "down"
                      : "pages"
                }
                size={13}
              />
              {value === "footer" ? "Pie" : WEBSITE_REGION_LABELS[value]}
            </button>
          ))}
        </div>
        {region !== "page" && (
          <p className={styles.sharedHint}>
            <WebsiteIcon name="layers" size={12} />
            {region === "header" ? "Compartida" : "Compartido"} en{" "}
            {document.pages.length}{" "}
            {document.pages.length === 1 ? "página" : "páginas"}
          </p>
        )}
        {panel === "structure" && (
          <>
            <div className={styles.sectionHeading}>
              <h2 className={styles.panelTitle}>Estructura</h2>
              <WebsiteIconButton
                icon="plus"
                label="Agregar un elemento"
                onClick={() => setPanel("insert")}
                disabled={busy}
              />
            </div>
            <WebsiteField label="Página" hideLabel>
              <WebsiteSelect
                aria-label="Página"
                value={page.id}
                onValueChange={(nextValue) => {
                  setPageId(nextValue);
                  setRegion("page");
                  setSelectedId(null);
                }}
                disabled={busy}
              >
                {document.pages.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </WebsiteSelect>
            </WebsiteField>
            <button
              type="button"
              className={`${styles.pageRoot} ${!selected ? styles.treeSelected : ""}`}
              onClick={() => setSelectedId(null)}
              aria-pressed={!selected}
            >
              <WebsiteIcon name="home" size={15} />
              <span>
                {region === "page"
                  ? "Página completa"
                  : region === "header"
                    ? "Cabecera completa"
                    : "Pie completo"}
              </span>
            </button>
            <WebsiteStructure
              device={mobile ? "mobile" : "desktop"}
              elements={regionElements}
              selectedId={selected?.id ?? null}
              onSelect={(id) => {
                if (!busy) setSelectedId(id);
              }}
            />
          </>
        )}
        {panel === "insert" && (
          <>
            <h2 className={styles.panelTitle}>Elementos</h2>
            <div className={styles.addButtons}>
              {(
                [
                  ["container", "Contenedor"],
                  ["text", "Texto"],
                  ["image", "Imagen"],
                  ["button", "Botón"],
                ] as const
              ).map(([type, label]) => (
                <button
                  type="button"
                  className={styles.insertButton}
                  key={type}
                  onClick={() => add(type)}
                  disabled={busy}
                  aria-label={`Agregar ${label.toLowerCase()}`}
                >
                  <WebsiteIcon name={type} size={25} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <p className={styles.insertionHint}>
              <WebsiteIcon
                name={selected?.type === "container" ? "container" : "home"}
                size={14}
              />
              <span>
                {selected?.type === "container"
                  ? `En ${selected.label}`
                  : region === "page"
                    ? `En ${page.title}`
                    : `En ${WEBSITE_REGION_LABELS[region].toLowerCase()}`}
              </span>
            </p>
            <h3 className={styles.sectionLabel}>Secciones listas</h3>
            <p className={styles.hint}>
              Cada elemento se puede editar y mover. La navegación y el pie se
              comparten en todo el sitio.
            </p>
            <div className={styles.sectionPresets}>
              {WEBSITE_SECTIONS.map((preset) => (
                <button
                  type="button"
                  className={styles.sectionPreset}
                  key={preset.key}
                  disabled={busy}
                  onClick={() => {
                    addSection(preset.key);
                  }}
                >
                  <WebsiteIcon
                    name={
                      preset.key === "cards"
                        ? "grid"
                        : preset.key === "navigation"
                          ? "pages"
                          : preset.key === "hero" || preset.key === "story"
                            ? "image"
                            : "container"
                    }
                    size={20}
                  />
                  <span>
                    {preset.name}
                    <small>{preset.description}</small>
                  </span>
                  <WebsiteIcon name="plus" size={14} />
                </button>
              ))}
            </div>
          </>
        )}
        {panel === "pages" && (
          <WebsitePagesPanel
            key={page.id}
            document={document}
            page={page}
            busy={busy}
            onRun={run}
            onSelect={(id) => {
              setPageId(id);
              setRegion("page");
              setSelectedId(null);
            }}
          />
        )}
        {panel === "history" && (
          <>
            <h2 className={styles.panelTitle}>Historial</h2>
            <p className={styles.hint}>Versiones guardadas de tu sitio.</p>
            {site.revisions.map((revision) => (
              <div className={styles.revision} key={revision.id}>
                <span className={styles.revisionIcon}>
                  <WebsiteIcon name="history" size={16} />
                </span>
                <div>
                  <strong>Versión {revision.number}</strong>
                  <span className={styles.revisionDate}>
                    {new Date(revision.createdAt).toLocaleString("es-AR", {
                      timeZone: "America/Argentina/Buenos_Aires",
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </span>
                  {(revision.isDraft || revision.isPublished) && (
                    <span className={styles.revisionState}>
                      {revision.isDraft ? "Actual" : ""}
                      {revision.isDraft && revision.isPublished ? " · " : ""}
                      {revision.isPublished ? "Publicada" : ""}
                    </span>
                  )}
                </div>
                <WebsiteIconButton
                  icon="undo"
                  label={`Restaurar versión ${revision.number} como borrador`}
                  disabled={busy || revision.isDraft}
                  onClick={() => mutate("restore", revision.id)}
                />
              </div>
            ))}
          </>
        )}
      </div>
      <div className={styles.panelFooter}>
        <WebsiteIcon name="globe" size={13} />
        <span>Editor de sitios</span>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Estilo del sitio"
          title="Estilo del sitio"
          onClick={() => {
            openSiteSettings();
          }}
        >
          <WebsiteIcon name="palette" size={16} />
        </button>
      </div>
    </aside>
  );
}
