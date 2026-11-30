import { packageDesign } from "@/lib/web-packages/templates";
import { useState } from "react";
import type {
  WebsiteCommand,
  WebsiteDocument,
  WebsitePage,
} from "@/types/websites";
import { websiteElementId, websitePageId } from "@/lib/websites/elements";
import { visitWebsiteElements } from "@/lib/websites/document";
import { WebsiteField } from "./WebsiteInspector";
import { WebsiteIconButton } from "./WebsiteControls";
import { WebsiteIcon } from "./WebsiteIcon";
import styles from "./WebsiteEditor.module.css";

export function WebsitePagesPanel({
  document,
  page,
  busy,
  onRun,
  onSelect,
}: {
  document: WebsiteDocument;
  page: WebsitePage;
  busy: boolean;
  onRun: (command: WebsiteCommand) => boolean;
  onSelect: (id: string) => void;
}) {
  const [editing, setEditing] = useState<"new" | "edit" | "copy" | null>(null);
  const [title, setTitle] = useState("");
  const [path, setPath] = useState("");
  const begin = (mode: "new" | "edit" | "copy") => {
    setTitle(
      mode === "new"
        ? ""
        : mode === "copy"
          ? `${page.title} (copia)`
          : page.title,
    );
    setPath(
      mode === "new"
        ? ""
        : mode === "copy"
          ? page.path === "/"
            ? "/inicio-copia"
            : `${page.path}-copia`
          : page.path,
    );
    setEditing(mode);
  };
  return (
    <>
      <div className={styles.sectionHeading}>
        <h2 className={styles.panelTitle}>Páginas</h2>
        <WebsiteIconButton
          icon="plus"
          label="Agregar página"
          onClick={() => begin("new")}
          disabled={busy}
        />
      </div>
      {!document.pages.some((p) => p.packageTemplate) && (
        <button
          type="button"
          className={styles.button}
          disabled={busy}
          onClick={() => {
            const template = packageDesign(document).page;
            if (onRun({ type: "page.add", page: template }))
              onSelect(template.id);
          }}
        >
          Crear ficha de paquetes
        </button>
      )}
      <div className={styles.pageList}>
        {document.pages.map((item) => (
          <button
            type="button"
            key={item.id}
            className={`${styles.pageItem} ${page.id === item.id ? styles.treeSelected : ""}`}
            aria-pressed={page.id === item.id}
            onClick={() => {
              onSelect(item.id);
              setEditing(null);
            }}
          >
            <WebsiteIcon
              name={item.path === "/" ? "home" : "pages"}
              size={16}
            />
            <span>
              {item.title}
              <small>
                {item.packageTemplate
                  ? "Plantilla · /viajes/nombre-del-paquete"
                  : item.path}
              </small>
            </span>
          </button>
        ))}
      </div>
      <div className={styles.row}>
        <WebsiteIconButton
          icon="edit"
          label="Editar página"
          onClick={() => begin("edit")}
          disabled={busy}
        />
        <WebsiteIconButton
          icon="copy"
          label="Duplicar página"
          onClick={() => begin("copy")}
          disabled={busy}
        />
        {page.path !== "/" && (
          <WebsiteIconButton
            icon="trash"
            label="Eliminar página"
            onClick={() => onRun({ type: "page.remove", pageId: page.id })}
            disabled={busy}
          />
        )}
      </div>
      {editing && (
        <form
          className={styles.section}
          onSubmit={(event) => {
            event.preventDefault();
            if (editing === "edit") {
              if (onRun({ type: "page.update", pageId: page.id, title, path }))
                setEditing(null);
              return;
            }
            const copy: WebsitePage = {
              id: websitePageId(),
              title,
              path,
              elements:
                editing === "copy" ? structuredClone(page.elements) : [],
            };
            visitWebsiteElements(
              { ...document, shared: undefined, pages: [copy] },
              (node) => {
                node.id = websiteElementId();
              },
            );
            if (onRun({ type: "page.add", page: copy })) {
              onSelect(copy.id);
              setEditing(null);
            }
          }}
        >
          <WebsiteField label="Título de página">
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              required
              maxLength={100}
              disabled={busy}
              placeholder="Nosotros"
            />
          </WebsiteField>
          <WebsiteField label="Dirección">
            <input
              value={path}
              onChange={(event) => setPath(event.target.value)}
              required
              maxLength={120}
              disabled={busy || (editing === "edit" && page.path === "/")}
              placeholder="/nosotros"
            />
          </WebsiteField>
          {editing === "edit" && (
            <p className={styles.hint}>
              Los enlaces a esta página se actualizan automáticamente.
            </p>
          )}
          <div className={styles.row}>
            <button className={styles.primary} disabled={busy}>
              {editing === "edit"
                ? "Aplicar cambios"
                : editing === "copy"
                  ? "Crear copia"
                  : "Crear página"}
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={() => setEditing(null)}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </>
  );
}
