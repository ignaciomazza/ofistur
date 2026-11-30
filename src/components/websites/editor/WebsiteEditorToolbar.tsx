"use client";
import { useRouter } from "next/navigation";
import { useWebsiteDetailsMenu } from "../useWebsiteDetailsMenu";
import { WebsiteIconButton } from "../WebsiteControls";
import styles from "../WebsiteEditor.module.css";
import { WebsiteIcon } from "../WebsiteIcon";
import type { ReadyWebsiteEditorSession } from "./useWebsiteEditorSession";
import type { WebsiteEditorWorkspace } from "./useWebsiteEditorWorkspace";
import type { WebsiteElementActions } from "./useWebsiteElementActions";

type Props = Pick<
  ReadyWebsiteEditorSession,
  | "document"
  | "site"
  | "dirty"
  | "busy"
  | "history"
  | "draftIsPublished"
  | "issues"
  | "navigateHistory"
  | "mutate"
  | "reload"
  | "askDiscard"
> &
  Pick<WebsiteEditorWorkspace, "mobile" | "setMobile"> &
  Pick<WebsiteElementActions, "openSiteSettings">;
export function WebsiteEditorToolbar({
  document,
  site,
  dirty,
  busy,
  history,
  draftIsPublished,
  issues,
  navigateHistory,
  mutate,
  reload,
  askDiscard,
  mobile,
  setMobile,
  openSiteSettings,
}: Props) {
  const siteMenuRef = useWebsiteDetailsMenu();
  const router = useRouter();
  return (
    <header className={styles.toolbar} data-website-toolbar>
      <div className={styles.project}>
        <a
          className={styles.backLink}
          href="/profile"
          aria-label="Volver a Ofistur"
          title="Volver a Ofistur"
          onClick={(event) => {
            if (dirty) {
              event.preventDefault();
              askDiscard(() => router.push("/profile"));
            }
          }}
        >
          <WebsiteIcon name="back" size={18} />
        </a>
        <span className={styles.appMark}>
          <WebsiteIcon name="layers" size={19} />
        </span>
        <div className={styles.projectName}>
          <h1>{document.name || "Mi web"}</h1>
          <span className={styles.status} aria-live="polite">
            <WebsiteIcon name={dirty ? "edit" : "check"} size={11} />
            {dirty ? "Sin guardar" : "Guardado"}
          </span>
        </div>
        <span className={styles.publishState}>
          <span
            className={site.isPublished ? styles.liveDot : styles.draftDot}
          />
          {site.isPublished
            ? draftIsPublished
              ? "Publicado"
              : "Cambios pendientes"
            : "Borrador"}
        </span>
      </div>
      <div
        className={styles.devices}
        role="group"
        aria-label="Tamaño del lienzo"
      >
        <WebsiteIconButton
          icon="desktop"
          label="Computadora"
          title="Vista de computadora"
          aria-pressed={!mobile}
          onClick={() => setMobile(false)}
        />
        <WebsiteIconButton
          icon="phone"
          label="Celular"
          title="Vista de celular"
          aria-pressed={mobile}
          onClick={() => setMobile(true)}
        />
      </div>
      <div className={styles.actions}>
        <div className={styles.historyActions}>
          <WebsiteIconButton
            icon="undo"
            label="Deshacer"
            onClick={() => navigateHistory("undo")}
            disabled={busy || !history.past.length}
          />
          <WebsiteIconButton
            icon="redo"
            label="Rehacer"
            onClick={() => navigateHistory("redo")}
            disabled={busy || !history.future.length}
          />
        </div>
        <span className={styles.toolbarDivider} />
        <a
          className={styles.iconButton}
          aria-label="Vista previa guardada"
          title="Vista previa del borrador guardado"
          href="/websites/preview"
          target="_blank"
          rel="noreferrer"
        >
          <WebsiteIcon name="eye" />
        </a>
        <WebsiteIconButton
          icon="save"
          label="Guardar borrador"
          className={dirty ? styles.savePending : undefined}
          title={
            dirty ? "Guardar borrador" : "Todos los cambios están guardados"
          }
          onClick={() => mutate("save")}
          disabled={busy || !dirty}
        />
        <a
          className={styles.iconButton}
          href="/websites/packages"
          aria-label="Paquetes"
          title="Administrar paquetes"
          onClick={(event) => {
            if (dirty) {
              event.preventDefault();
              askDiscard(() => router.push("/websites/packages"));
            }
          }}
        >
          <WebsiteIcon name="package" />
        </a>
        <details className={styles.moreMenu} ref={siteMenuRef}>
          <summary aria-label="Opciones del sitio" title="Opciones del sitio">
            <WebsiteIcon name="more" />
          </summary>
          <div className={styles.menuContent}>
            <button
              type="button"
              onClick={() => {
                openSiteSettings();
                if (siteMenuRef.current) siteMenuRef.current.open = false;
              }}
            >
              <WebsiteIcon name="palette" size={16} />
              Estilo del sitio
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (siteMenuRef.current) siteMenuRef.current.open = false;
                void reload();
              }}
            >
              <WebsiteIcon name="history" size={16} />
              Recargar borrador guardado
            </button>
            {site.isPublished && (
              <a href={site.publicUrl} target="_blank" rel="noreferrer">
                <WebsiteIcon name="external" size={16} />
                Ver sitio publicado
              </a>
            )}
            {site.canPublish && (
              <a href="/websites/domain" onClick={(event) => {
                if (dirty) {
                  event.preventDefault();
                  askDiscard(() => router.push("/websites/domain"));
                }
              }}>
                <WebsiteIcon name="globe" size={16} />
                Dominio propio
              </a>
            )}
            {site.isPublished && site.canPublish && (
              <button
                type="button"
                className={styles.dangerText}
                disabled={busy}
                onClick={() => {
                  if (siteMenuRef.current) siteMenuRef.current.open = false;
                  void mutate("unpublish");
                }}
              >
                <WebsiteIcon name="globe" size={16} />
                Retirar publicación
              </button>
            )}
          </div>
        </details>
        {site.canPublish && (
          <span
            className={styles.tooltip}
            data-tooltip={
              dirty
                ? "Guardá el borrador para publicar"
                : issues.length
                  ? `${issues.length} pendientes antes de publicar`
                  : draftIsPublished
                    ? "Esta versión ya está publicada"
                    : "Publicar cambios guardados"
            }
          >
            <button
              className={styles.primary}
              aria-label={busy ? "Procesando publicación" : "Publicar"}
              title={
                dirty
                  ? "Guardá el borrador para publicar"
                  : issues.length
                    ? "Revisá los pendientes antes de publicar"
                    : draftIsPublished
                      ? "Esta versión ya está publicada"
                      : "Publicar cambios guardados"
              }
              onClick={() => mutate("publish")}
              disabled={busy || dirty || issues.length > 0 || draftIsPublished}
            >
              <WebsiteIcon name="publish" size={15} />
              <span>{busy ? "Procesando…" : "Publicar"}</span>
            </button>
          </span>
        )}
      </div>
    </header>
  );
}
