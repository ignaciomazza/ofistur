"use client";

import { useEffect, useRef, useState } from "react";
import { websitesRequest } from "@/utils/websitesApi";
import { WebsiteIcon } from "./WebsiteIcon";
import editor from "./WebsiteEditor.module.css";
import styles from "./WebsiteDiscardDialog.module.css";

type Link = { id: string; expiresAt: string | null; url?: string };
type Confirmation = "revoke" | "removeExpiry";
const endpoint = "/api/websites/preview-link";

// Start the clipboard write during the click, even on browsers that require
// user activation before the server has returned the private link.
async function writeClipboard(url: Promise<string>) {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const text = url.then(
        (value) => new Blob([value], { type: "text/plain" }),
      );
      await navigator.clipboard.write([
        new ClipboardItem({ "text/plain": text }),
      ]);
    } else {
      await navigator.clipboard.writeText(await url);
    }
    return true;
  } catch {
    return false;
  }
}

export function WebsiteSharePreview({ version }: { version: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const copyRequest = useRef<AbortController | null>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [copyState, setCopyState] = useState<
    "idle" | "copying" | "copied" | "manual"
  >("idle");
  const [copyError, setCopyError] = useState("");

  useEffect(() => {
    if (copyState !== "copied") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  async function copyLink() {
    if (!link || copyRequest.current) return;
    const controller = new AbortController();
    copyRequest.current = controller;
    setCopyState("copying");
    setCopyError("");
    try {
      const url = websitesRequest<{ path: string }>(
        endpoint,
        { action: "copy", id: link.id },
        "POST",
        controller.signal,
      ).then(({ path }) => new URL(path, window.location.origin).href);
      const [value, copied] = await Promise.all([url, writeClipboard(url)]);
      if (controller.signal.aborted) return;
      if (!copied) setLink({ ...link, url: value });
      setCopyState(copied ? "copied" : "manual");
    } catch (e) {
      if (controller.signal.aborted) return;
      setLink({ ...link, url: undefined });
      setCopyState("idle");
      setCopyError(
        e instanceof Error ? e.message : "No se pudo copiar el enlace.",
      );
    } finally {
      if (copyRequest.current === controller) copyRequest.current = null;
    }
  }

  async function request(action: "check" | "create" | Confirmation) {
    setError("");
    setBusy(true);
    setCopyState("idle");
    setCopyError("");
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
      if (!dialog.current?.open) return;
      const active = result.link;
      setRevoked(action === "revoke" && !active);
      setLink(
        active && {
          ...active,
          url: result.path
            ? new URL(result.path, window.location.origin).href
            : action === "removeExpiry" && active.id === link?.id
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
        onClose={() => {
          copyRequest.current?.abort();
          copyRequest.current = null;
          setLink(null);
        }}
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
                  disabled={copyState === "copying"}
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
            {copyError && <p role="alert">{copyError}</p>}
            {link.url && (
              <label>
                {copyState === "manual"
                  ? "El navegador no permitió copiar. Seleccioná el enlace y copialo manualmente."
                  : "Enlace de vista previa"}
                <input
                  className={editor.previewUrl}
                  aria-label="Enlace de vista previa"
                  readOnly
                  value={link.url}
                  onFocus={(e) => e.target.select()}
                />
              </label>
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
                  disabled={copyState === "copying"}
                  onClick={() => setConfirmation("revoke")}
                >
                  Desactivar enlace
                </button>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={copyState === "copying"}
                  onClick={() => void copyLink()}
                  aria-live="polite"
                >
                  {copyState === "copying"
                    ? "Copiando…"
                    : copyState === "copied"
                      ? "Copiado"
                      : "Copiar enlace"}
                </button>
              </>
            ))}
        </div>
      </dialog>
    </>
  );
}
