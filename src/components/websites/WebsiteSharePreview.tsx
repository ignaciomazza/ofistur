"use client";

import { useRef, useState } from "react";
import { websitesRequest } from "@/utils/websitesApi";
import { WebsiteIcon } from "./WebsiteIcon";
import editor from "./WebsiteEditor.module.css";
import styles from "./WebsiteDiscardDialog.module.css";

type Link = { id: string; expiresAt: string; url?: string };
const endpoint = "/api/websites/preview-link";

export function WebsiteSharePreview({ version }: { version: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [copied, setCopied] = useState(false);

  async function request(action: "check" | "create" | "revoke") {
    setError("");
    setBusy(true);
    setCopied(false);
    setConfirmRevoke(false);
    try {
      const result = await websitesRequest<{
        link: Link | null;
        path?: string;
      }>(
        endpoint,
        action === "check"
          ? undefined
          : action === "create"
            ? { version }
            : { id: link?.id },
        action === "revoke" ? "DELETE" : "POST",
      );
      const active = result.link;
      setLink(
        active && {
          ...active,
          url: result.path
            ? new URL(result.path, window.location.origin).href
            : active.id === link?.id
              ? link.url
              : undefined,
        },
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo consultar el enlace.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={editor.button}
        aria-label="Compartir vista previa"
        title="Compartir vista previa"
        disabled={busy}
        onClick={() => {
          dialog.current?.showModal();
          void request("check");
        }}
      >
        <WebsiteIcon name="link" size={16} />
        <span>Compartir</span>
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="preview-share-title"
      >
        <h2 id="preview-share-title">
          {confirmRevoke ? "¿Desactivar el enlace?" : "Compartir vista previa"}
        </h2>
        {busy ? (
          <p role="status">Consultando el enlace…</p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : confirmRevoke ? (
          <p>
            Las personas que lo recibieron perderán el acceso. Después podés
            crear otro enlace.
          </p>
        ) : !link ? (
          <p>
            Durante 7 días, cualquiera con el enlace podrá ver la web y los
            paquetes en borrador sin iniciar sesión. Al recargar verá los
            cambios que guardes, incluidos los paquetes nuevos.
          </p>
        ) : (
          <>
            <p>
              El enlace sigue activo hasta el{" "}
              {new Date(link.expiresAt).toLocaleString("es-AR", {
                dateStyle: "long",
                timeStyle: "short",
                hour12: false,
              })}
              . Quienes lo tengan verán los últimos cambios guardados en la web
              y los paquetes al recargar la página.
            </p>
            {link.url ? (
              <label>
                Copiá el enlace antes de recargar la página.
                <input
                  className={editor.previewUrl}
                  aria-label="Enlace de vista previa"
                  readOnly
                  value={link.url}
                  onFocus={(e) => e.target.select()}
                />
              </label>
            ) : (
              <p>
                El enlace original sigue funcionando. Por privacidad, solo se
                muestra al crearlo.
              </p>
            )}
          </>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.button}
            onClick={() =>
              confirmRevoke ? setConfirmRevoke(false) : dialog.current?.close()
            }
          >
            {confirmRevoke ? "Cancelar" : "Cerrar"}
          </button>
          {!busy &&
            !error &&
            (!link ? (
              <button
                type="button"
                className={styles.primary}
                onClick={() => void request("create")}
              >
                Crear enlace
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className={styles.button}
                  onClick={() =>
                    confirmRevoke
                      ? void request("revoke")
                      : setConfirmRevoke(true)
                  }
                >
                  {confirmRevoke ? "Sí, desactivar" : "Desactivar enlace"}
                </button>
                {!confirmRevoke && link.url && (
                  <button
                    type="button"
                    className={styles.primary}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(link.url!);
                        setCopied(true);
                      } catch {
                        dialog.current?.querySelector("input")?.select();
                      }
                    }}
                  >
                    {copied ? "Copiado" : "Copiar enlace"}
                  </button>
                )}
              </>
            ))}
        </div>
      </dialog>
    </>
  );
}
