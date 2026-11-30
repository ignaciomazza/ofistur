"use client";
import { visitWebsiteElements } from "@/lib/websites/document";
import { WEBSITE_REGION_LABELS } from "@/lib/websites/regions";
import { websiteHiddenAncestor } from "@/lib/websites/visibility";
import type { WebsiteElement } from "@/types/websites";
import { WebsiteIconButton } from "../WebsiteControls";
import styles from "../WebsiteEditor.module.css";
import { WebsiteIcon } from "../WebsiteIcon";
import { WebsiteField, WebsiteInspector } from "../WebsiteInspector";
import { WebsiteSelect } from "../WebsiteSelect";
import type { ReadyWebsiteEditorSession } from "./useWebsiteEditorSession";
import type { WebsiteEditorWorkspace } from "./useWebsiteEditorWorkspace";
import type { WebsiteElementActions } from "./useWebsiteElementActions";
import { WebsiteSiteSettings } from "./WebsiteSiteSettings";

type Props = Pick<
  ReadyWebsiteEditorSession,
  | "document"
  | "page"
  | "site"
  | "selected"
  | "parent"
  | "region"
  | "regionElements"
  | "setSelectedId"
  | "clipboard"
  | "setClipboard"
  | "busy"
  | "run"
  | "setMediaTarget"
> &
  Pick<
    WebsiteEditorWorkspace,
    "mobile" | "setMobile" | "mobilePanel" | "setMobilePanel" | "focusText"
  > &
  Pick<
    WebsiteElementActions,
    "copySelection" | "duplicate" | "pasteSelection" | "move"
  >;
export function WebsiteEditorSelectionPanel({
  document,
  page,
  site,
  selected,
  parent,
  region,
  regionElements,
  setSelectedId,
  clipboard,
  setClipboard,
  busy,
  run,
  setMediaTarget,
  mobile,
  setMobile,
  mobilePanel,
  setMobilePanel,
  focusText,
  copySelection,
  duplicate,
  pasteSelection,
  move,
}: Props) {
  const hiddenBy = selected
    ? websiteHiddenAncestor(
        regionElements,
        selected.id,
        mobile ? "mobile" : "desktop",
      )
    : null;
  const containers: WebsiteElement[] = [];
  visitWebsiteElements(
    {
      ...document,
      shared: undefined,
      pages: [{ ...page, elements: regionElements }],
    },
    (item) => {
      if (item.type === "container") containers.push(item);
    },
  );
  return (
    <aside
      className={`${styles.right} ${mobilePanel === "right" ? styles.panelVisible : ""}`}
      data-website-panel="right"
      aria-label="Propiedades del sitio"
      role={mobilePanel === "right" ? "dialog" : undefined}
      aria-modal={mobilePanel === "right" || undefined}
    >
      <div className={styles.inspectorTop}>
        <span>{selected ? "Propiedades" : "Diseño del sitio"}</span>
        <div className={styles.actions}>
          {selected && (
            <>
              <WebsiteIconButton
                icon="copy"
                label="Copiar elemento"
                title="Copiar elemento · ⌘/Ctrl+C"
                onClick={copySelection}
                disabled={busy}
              />
              <WebsiteIconButton
                icon="duplicate"
                label="Duplicar elemento"
                onClick={duplicate}
                disabled={busy}
              />
            </>
          )}
          <WebsiteIconButton
            icon="paste"
            label="Pegar elemento"
            title={
              !clipboard
                ? "Copiá un elemento primero"
                : selected
                  ? `Pegar después de ${selected.label || "este elemento"} · ⌘/Ctrl+V`
                  : `Pegar al final de ${region === "page" ? page.title : WEBSITE_REGION_LABELS[region]} · ⌘/Ctrl+V`
            }
            onClick={() => pasteSelection()}
            disabled={busy || clipboard?.siteId !== site.id}
          />
          {selected && (
            <WebsiteIconButton
              icon="trash"
              label="Eliminar elemento"
              className={styles.dangerButton}
              disabled={busy}
              onClick={() =>
                run({
                  type: "element.remove",
                  pageId: page.id,
                  elementId: selected.id,
                })
              }
            />
          )}
          <button
            type="button"
            className={`${styles.iconButton} ${styles.mobileOnly}`}
            data-panel-close
            aria-label="Cerrar propiedades"
            onClick={() => setMobilePanel(null)}
          >
            <WebsiteIcon name="close" />
          </button>
        </div>
      </div>
      <div className={styles.inspectorBody}>
        {clipboard?.siteId === site.id && (
          <div className={styles.clipboardNote} aria-label="Elemento copiado">
            <div className={styles.clipboardHeading}>
              <WebsiteIcon name="paste" size={16} />
              <div>
                <strong title={clipboard.element.label}>
                  Copiado: {clipboard.element.label || "Elemento"}
                </strong>
                <span>
                  {selected
                    ? `Pegar después de ${selected.label || "este elemento"}`
                    : `Pegar al final de ${region === "page" ? page.title : WEBSITE_REGION_LABELS[region]}`}
                </span>
              </div>
              <WebsiteIconButton
                icon="close"
                label="Vaciar copia"
                onClick={() => setClipboard(null)}
                disabled={busy}
              />
            </div>
            {selected?.type === "container" && (
              <button
                type="button"
                className={styles.clipboardInside}
                disabled={busy}
                onClick={() => pasteSelection(true)}
                title="Pegar dentro · ⌘/Ctrl+Shift+V"
              >
                <WebsiteIcon name="paste" size={14} />
                Pegar dentro
              </button>
            )}
          </div>
        )}
        {selected ? (
          <>
            {parent && (
              <button
                type="button"
                className={styles.parentButton}
                onClick={() => setSelectedId(parent.id)}
                disabled={busy}
              >
                <WebsiteIcon name="up" size={12} />
                <span>{parent.label || "Contenedor padre"}</span>
              </button>
            )}
            {region !== "page" && (
              <p className={styles.sharedNotice}>
                <WebsiteIcon name="layers" size={14} />
                Los cambios se aplican en todas las páginas.
              </p>
            )}
            {region === "page" && selected.type === "container" && !parent && (
              <details className={`${styles.section} ${styles.disclosure}`}>
                <summary>
                  <WebsiteIcon name="layers" size={15} />
                  Compartir sección
                  <WebsiteIcon name="chevron" size={13} />
                </summary>
                <div className={styles.detailsContent}>
                  <p className={styles.hint}>
                    Se usará en todas las páginas. Las copias idénticas al
                    inicio o al final se unificarán; las diferentes se
                    conservan.
                  </p>
                  <div className={styles.row}>
                    {(["header", "footer"] as const).map((slot) => (
                      <button
                        type="button"
                        key={slot}
                        className={styles.button}
                        aria-label={`Compartir como ${slot === "header" ? "cabecera" : "pie de página"}`}
                        disabled={
                          busy || Boolean(document.shared?.[slot].length)
                        }
                        onClick={() =>
                          run({
                            type: "shared.promote",
                            pageId: page.id,
                            elementId: selected.id,
                            region: slot,
                          })
                        }
                      >
                        <WebsiteIcon
                          name={slot === "header" ? "up" : "down"}
                          size={14}
                        />
                        {slot === "header" ? "Cabecera" : "Pie"}
                      </button>
                    ))}
                  </div>
                </div>
              </details>
            )}
            <WebsiteInspector
              hiddenBy={hiddenBy}
              onSelectHiddenParent={setSelectedId}
              key={selected.id}
              previewMobile={mobile}
              onPreviewMobileChange={setMobile}
              element={selected}
              document={document}
              packages={site.packages}
              onChange={(element) =>
                run({ type: "element.update", pageId: page.id, element })
              }
              onImage={() => {
                setMediaTarget({
                  kind: "replace",
                  pageId: page.id,
                  region,
                  elementId: selected.id,
                });
                setMobilePanel(null);
              }}
              onBackgroundImage={() => {
                setMediaTarget({
                  kind: "background",
                  pageId: page.id,
                  region,
                  elementId: selected.id,
                });
                setMobilePanel(null);
              }}
              busy={busy}
              onEditText={() => {
                setMobilePanel(null);
                focusText(selected.id);
              }}
            />
            <details className={`${styles.section} ${styles.disclosure}`}>
              <summary>
                <WebsiteIcon name="layers" size={15} />
                Orden y ubicación
                <WebsiteIcon name="chevron" size={13} />
              </summary>
              <div className={styles.detailsContent}>
                <div className={styles.orderActions}>
                  <span>Orden</span>
                  <WebsiteIconButton
                    icon="up"
                    label="Mover antes"
                    onClick={() => move(-1)}
                    disabled={busy}
                  />
                  <WebsiteIconButton
                    icon="down"
                    label="Mover después"
                    onClick={() => move(1)}
                    disabled={busy}
                  />
                </div>
                <WebsiteField label="Mover a contenedor">
                  <WebsiteSelect
                    aria-label="Mover a contenedor"
                    value=""
                    disabled={busy}
                    onValueChange={(nextValue) => {
                      if (nextValue)
                        run({
                          type: "element.move",
                          pageId: page.id,
                          elementId: selected.id,
                          parentId: nextValue === "page" ? null : nextValue,
                          index: 0,
                        });
                    }}
                  >
                    <option value="">Elegir destino…</option>
                    <option value="page">
                      {region === "page"
                        ? "Página completa"
                        : WEBSITE_REGION_LABELS[region]}
                    </option>
                    {containers
                      .filter((item) => item.id !== selected.id)
                      .map((item) => (
                        <option value={item.id} key={item.id}>
                          {item.label}
                        </option>
                      ))}
                  </WebsiteSelect>
                </WebsiteField>
              </div>
            </details>
          </>
        ) : (
          <WebsiteSiteSettings document={document} busy={busy} run={run} />
        )}
      </div>
    </aside>
  );
}
