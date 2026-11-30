"use client";
import { WebsiteIcon } from "../WebsiteIcon";
import styles from "../WebsitePackages.module.css";
import { PACKAGE_STATUS_LABELS as statuses } from "../WebsitePackagesOverview";
import { useWebsiteDetailsMenu } from "../useWebsiteDetailsMenu";
import type { useWebsitePackagesSession } from "./useWebsitePackagesSession";
type Props = Pick<
  ReturnType<typeof useWebsitePackagesSession>,
  | "editing"
  | "content"
  | "selected"
  | "dirty"
  | "busy"
  | "step"
  | "site"
  | "issues"
  | "loading"
  | "backToLibrary"
  | "duplicate"
  | "action"
  | "choose"
>;
export function WebsitePackagesToolbar({
  editing,
  content,
  selected,
  dirty,
  busy,
  step,
  site,
  issues,
  loading,
  backToLibrary,
  duplicate,
  action,
  choose,
}: Props) {
  const actionsRef = useWebsiteDetailsMenu();
  return (
    <header className={styles.topbar}>
      <div className={styles.pageTitle}>
        {editing ? (
          <button
            type="button"
            className={styles.backLink}
            onClick={backToLibrary}
            disabled={busy}
          >
            <WebsiteIcon name="back" size={15} />
            Paquetes
          </button>
        ) : (
          <p className={styles.breadcrumb}>Mi web</p>
        )}
        <h1>{editing ? content.title || "Nuevo paquete" : "Paquetes"}</h1>
        <p className={styles.pageDescription}>
          {editing
            ? (selected ? statuses[selected.status] : "Borrador") +
              " · " +
              (dirty
                ? "Cambios sin guardar"
                : selected
                  ? "Guardado"
                  : "Nueva propuesta")
            : "Administrá las propuestas que mostrás en tu web."}
        </p>
      </div>
      <div className={styles.actions}>
        {editing ? (
          <>
            {selected && (
              <details ref={actionsRef} className={styles.moreActions}>
                <summary
                  aria-label="Más acciones del paquete"
                  title="Más acciones"
                >
                  <WebsiteIcon name="more" size={20} />
                </summary>
                <div className={styles.moreMenu}>
                  {selected.status !== "ARCHIVED" && (
                    <a
                      href={"/websites/preview?package=" + selected.id}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => {
                        if (actionsRef.current) actionsRef.current.open = false;
                      }}
                    >
                      <WebsiteIcon name="eye" size={16} />
                      Vista previa guardada
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={busy || dirty}
                    onClick={() => {
                      if (actionsRef.current) actionsRef.current.open = false;
                      duplicate();
                    }}
                  >
                    <WebsiteIcon name="copy" size={16} />
                    Duplicar paquete
                  </button>
                </div>
              </details>
            )}
            <button
              type="button"
              className={
                step === 3 && site?.canPublish ? styles.button : styles.primary
              }
              disabled={busy || !dirty || !content.title.trim()}
              onClick={() => void action("save")}
            >
              <WebsiteIcon name="save" size={16} />
              Guardar borrador
            </button>
            {step === 3 && site?.canPublish && (
              <button
                type="button"
                className={styles.primary}
                disabled={
                  busy ||
                  dirty ||
                  !selected ||
                  issues.length > 0 ||
                  (selected.status === "PUBLISHED" &&
                    !selected.hasUnpublishedChanges)
                }
                onClick={() => void action("publish")}
              >
                <WebsiteIcon name="publish" size={16} />
                Publicar paquete
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            className={styles.primary}
            disabled={loading || busy || !site}
            onClick={() => choose()}
          >
            <WebsiteIcon name="plus" size={17} />
            Nuevo paquete
          </button>
        )}
      </div>
    </header>
  );
}
