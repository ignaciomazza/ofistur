"use client";

import { useRef, useState } from "react";
import { websitesRequest } from "@/utils/websitesApi";
import { WebsiteIcon } from "./WebsiteIcon";
import editor from "./WebsiteEditor.module.css";
import styles from "./WebsiteDiscardDialog.module.css";

type Link = { id: string; expiresAt: string | null; url?: string };
type Confirmation = "revoke" | "removeExpiry";
const endpoint = "/api/websites/preview-link";

export function WebsiteSharePreview({ version }: { version: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [copied, setCopied] = useState(false);

  async function request(action: "check" | "create" | Confirmation) {
    setError("");
    setBusy(true);
    setCopied(false);
    setConfirmation(null);
    setRevoked(false);
    try {
      const options = {
        check: { method: "GET", body: undefined },
        create: { method: "POST", body: { version } },
        removeExpiry: {
          method: "PATCH",
          body: { id: link?.id, expiresAt: null },
        },
        revoke: { method: "DELETE", body: { id: link?.id } },
      }[action];
      const result = await websitesRequest<{
        link: Link | null;
        path?: string;
      }>(endpoint, options.body, options.method);
      const active = result.link;
      setRevoked(action === "revoke" && !active);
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
          {confirmation === "revoke"
            ? "¿Desactivar el enlace?"
            : confirmation === "removeExpiry"
              ? "¿Quitar el vencimiento?"
              : "Compartir vista previa"}
        </h2>
        {busy ? (
          <p role="status">Consultando el enlace…</p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : confirmation === "revoke" ? (
          <p>
            El enlace dejará de funcionar para todos. Quienes ya lo abrieron
            perderán el acceso al navegar o recargar. Para volver a compartir,
            vas a tener que crear otro enlace.
          </p>
        ) : confirmation === "removeExpiry" ? (
          <p>
            Cualquiera con el enlace podrá ver los borradores y los cambios que
            guardes hasta que desactives el enlace. La dirección seguirá siendo
            la misma.
          </p>
        ) : !link ? (
          <>
            {revoked && <p role="status">Enlace desactivado.</p>}
            <p>
              Cualquiera con el enlace podrá ver la web y los paquetes en
              borrador sin iniciar sesión. El enlace vence en 7 días. Después de
              crearlo podés quitar el vencimiento o desactivarlo.
            </p>
          </>
        ) : (
          <>
            {link.expiresAt ? (
              <p>
                Vence el{" "}
                {new Date(link.expiresAt).toLocaleString("es-AR", {
                  dateStyle: "long",
                  timeStyle: "short",
                  hour12: false,
                })}
                .{" "}
                <button
                  type="button"
                  className={editor.removeExpiry}
                  onClick={() => setConfirmation("removeExpiry")}
                >
                  Quitar vencimiento
                </button>
              </p>
            ) : (
              <p role="status">
                <strong>Enlace activo sin vencimiento.</strong> Podés
                desactivarlo cuando quieras.
              </p>
            )}
            <p>
              Al recargar, cualquiera con el enlace verá los últimos cambios
              guardados en la web y los paquetes, incluidos los borradores
              nuevos.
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
                Por privacidad, la dirección solo se muestra al crear el enlace.
              </p>
            )}
          </>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.button}
            onClick={() =>
              confirmation ? setConfirmation(null) : dialog.current?.close()
            }
          >
            {confirmation ? "Cancelar" : "Cerrar"}
          </button>
          {!busy &&
            !error &&
            (confirmation ? (
              <button
                type="button"
                className={styles.primary}
                onClick={() => void request(confirmation)}
              >
                {confirmation === "revoke"
                  ? "Sí, desactivar"
                  : "Sí, quitar vencimiento"}
              </button>
            ) : !link ? (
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
                  onClick={() => setConfirmation("revoke")}
                >
                  Desactivar enlace
                </button>
                {link.url && (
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
