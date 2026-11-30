"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { websiteSearchMatches } from "@/lib/websites/search";
import type { WebsiteMedia } from "@/types/websites";
import { WEBSITE_IMAGE_LIBRARY } from "@/lib/websites/media-library";
import {
  WEBSITE_UPLOAD_TYPES,
  WEBSITE_UPLOAD_UNAVAILABLE_MESSAGE,
  type WebsiteUploadConfiguration,
} from "@/lib/websites/media-uploads";
import { uploadWebsiteImage, websitesRequest } from "@/utils/websitesApi";
import { WebsiteIcon } from "./WebsiteIcon";
import styles from "./WebsiteMediaPicker.module.css";

type Choice =
  | { kind: "media"; media: WebsiteMedia }
  | { kind: "example"; key: string; name: string };

export function WebsiteMediaPicker({
  currentId,
  onChoose,
  onClose,
}: {
  currentId?: string | null;
  onChoose: (media: WebsiteMedia) => boolean;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const [assets, setAssets] = useState<WebsiteMedia[]>([]);
  const [configuration, setConfiguration] =
    useState<WebsiteUploadConfiguration | null>(null);
  const [tab, setTab] = useState<"own" | "examples">("own");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Choice | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (dialog && !dialog.open) dialog.showModal();
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      requestRef.current?.abort();
      dialog?.close();
      document.body.style.overflow = overflow;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    websitesRequest<{
      media: WebsiteMedia[];
      upload: WebsiteUploadConfiguration;
    }>("/api/websites/media", undefined, "GET", controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setAssets(result.media);
        setConfiguration(result.upload);
        const current = result.media.find((asset) => asset.id === currentId);
        if (current) setSelected({ kind: "media", media: current });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [currentId, retry]);

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length || !configuration?.enabled || busy) return;
    if (files.length > configuration.batch) {
      setError(`Elegí hasta ${configuration.batch} imágenes por vez.`);
      return;
    }
    const invalid = files.find(
      (file) =>
        !WEBSITE_UPLOAD_TYPES.includes(
          file.type as (typeof WEBSITE_UPLOAD_TYPES)[number],
        ) ||
        !file.size ||
        file.size > configuration.maxBytes,
    );
    if (invalid) {
      setError(`${invalid.name}: usá PNG, JPG o WEBP de hasta 8 MB.`);
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    setError("");
    setTab("own");
    setSearch("");
    setSelected(null);
    setProgress({ done: 0, total: files.length });
    let done = 0;
    try {
      for (const file of files) {
        const { media } = await uploadWebsiteImage(file, controller.signal);
        if (controller.signal.aborted) return;
        setAssets((current) => [
          media,
          ...current.filter((asset) => asset.id !== media.id),
        ]);
        setSelected({ kind: "media", media });
        setProgress({ done: ++done, total: files.length });
      }
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          `${done ? `Se guardaron ${done} de ${files.length} imágenes. ` : ""}${error instanceof Error ? error.message : "No se pudo completar la carga."}`,
        );
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        setProgress(null);
      }
      if (requestRef.current === controller) requestRef.current = null;
    }
  };
  const choose = async () => {
    if (!selected || busy) return;
    if (selected.kind === "media") {
      if (!onChoose(selected.media))
        setError(
          "No pudimos usar esta imagen en el bloque elegido. Elegí otro destino e intentá nuevamente.",
        );
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    setError("");
    try {
      const { media } = await websitesRequest<{ media: WebsiteMedia }>(
        "/api/websites/media",
        { libraryKey: selected.key },
        "POST",
        controller.signal,
      );
      if (!controller.signal.aborted && !onChoose(media))
        setError(
          "No pudimos usar esta imagen en el bloque elegido. Elegí otro destino e intentá nuevamente.",
        );
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : "No se pudo elegir la imagen.",
        );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (requestRef.current === controller) requestRef.current = null;
    }
  };
  const owned = assets.filter((asset) => asset.source === "LOCAL_UPLOAD");
  const query = search.trim().toLocaleLowerCase();
  const visible = owned.filter((asset) =>
    websiteSearchMatches(asset.name, query),
  );
  const examples = WEBSITE_IMAGE_LIBRARY.filter((asset) =>
    websiteSearchMatches(asset.name, query),
  );
  const selectedName =
    selected?.kind === "media" ? selected.media.name : selected?.name;
  if (typeof document === "undefined") return null;
  return createPortal(
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="website-media-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.surface}>
        <header className={styles.header}>
          <div>
            <h2 id="website-media-title">Imágenes</h2>
            <p>Subilas una vez. Usalas en cualquier página.</p>
          </div>
          <button
            type="button"
            className={styles.close}
            aria-label="Cerrar biblioteca de imágenes"
            onClick={onClose}
          >
            <WebsiteIcon name="close" size={18} />
          </button>
        </header>
        <div className={styles.tools}>
          <div
            className={styles.tabs}
            role="group"
            aria-label="Origen de las imágenes"
          >
            <button
              type="button"
              aria-pressed={tab === "own"}
              onClick={() => setTab("own")}
            >
              Mis imágenes <span>{owned.length}</span>
            </button>
            <button
              type="button"
              aria-pressed={tab === "examples"}
              onClick={() => setTab("examples")}
            >
              De ejemplo
            </button>
          </div>
          <button
            type="button"
            className={styles.upload}
            disabled={busy || loading || !configuration?.enabled}
            onClick={() => inputRef.current?.click()}
          >
            <WebsiteIcon name="publish" size={15} />
            Subir imágenes
          </button>
          <input
            ref={inputRef}
            className={styles.file}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            aria-label="Archivos de imagen"
            onChange={upload}
          />
        </div>
        <div className={styles.search}>
          <WebsiteIcon name="image" size={16} />
          <input
            ref={searchRef}
            aria-label="Buscar imágenes"
            placeholder="Buscar por nombre…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <span>PNG, JPG, WEBP · hasta 8 MB</span>
        </div>
        {error && (
          <div className={styles.error} role="alert">
            {error}
            {!configuration && !loading && (
              <button
                type="button"
                onClick={() => setRetry((value) => value + 1)}
              >
                Reintentar
              </button>
            )}
          </div>
        )}
        {configuration && !configuration.enabled && (
          <p className={styles.note}>{WEBSITE_UPLOAD_UNAVAILABLE_MESSAGE}</p>
        )}
        {progress && (
          <div className={styles.progress} role="status">
            <span>
              Subiendo {Math.min(progress.done + 1, progress.total)} de{" "}
              {progress.total}…
            </span>
            <progress max={progress.total} value={progress.done} />
          </div>
        )}
        <div className={styles.content} aria-busy={busy}>
          {loading ? (
            <p className={styles.empty} role="status">
              Cargando imágenes…
            </p>
          ) : tab === "own" ? (
            visible.length ? (
              <div className={styles.grid}>
                {visible.map((media) => (
                  <button
                    type="button"
                    key={media.id}
                    className={styles.asset}
                    aria-label={`Seleccionar ${media.name}`}
                    aria-pressed={
                      selected?.kind === "media" &&
                      selected.media.id === media.id
                    }
                    onClick={() => setSelected({ kind: "media", media })}
                  >
                    <span className={styles.picture}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={media.previewUrl} alt="" loading="lazy" />
                    </span>
                    <span className={styles.name}>{media.name}</span>
                    <small>
                      {media.sizeBytes
                        ? `${Math.max(1, Math.round(media.sizeBytes / 1024))} KB`
                        : "Imagen"}
                    </small>
                  </button>
                ))}
              </div>
            ) : (
              <div className={styles.empty}>
                <WebsiteIcon name="image" size={32} />
                <h3>
                  {query ? "Sin resultados" : "Tu biblioteca empieza acá"}
                </h3>
                <p>
                  {query
                    ? "Probá con otro nombre."
                    : "Agregá las fotos y el logo de tu agencia."}
                </p>
                {!query && (
                  <button
                    type="button"
                    className={styles.upload}
                    disabled={busy || !configuration?.enabled}
                    onClick={() => inputRef.current?.click()}
                  >
                    Subir mi primera imagen
                  </button>
                )}
              </div>
            )
          ) : examples.length ? (
            <div className={styles.grid}>
              {examples.map((example) => (
                <button
                  type="button"
                  key={example.key}
                  className={styles.asset}
                  aria-label={`Seleccionar ${example.name}`}
                  aria-pressed={
                    selected?.kind === "example"
                      ? selected.key === example.key
                      : selected?.kind === "media" &&
                        selected.media.libraryKey === example.key
                  }
                  onClick={() =>
                    setSelected({
                      kind: "example",
                      key: example.key,
                      name: example.name,
                    })
                  }
                >
                  <span className={styles.picture}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={example.path} alt="" loading="lazy" />
                  </span>
                  <span className={styles.name}>{example.name}</span>
                  <small>De ejemplo</small>
                </button>
              ))}
            </div>
          ) : (
            <p className={styles.empty}>
              No encontramos imágenes con ese nombre.
            </p>
          )}
        </div>
        <footer className={styles.footer}>
          <span>{selectedName ?? "Elegí una imagen para continuar"}</span>
          <button
            type="button"
            className={styles.use}
            disabled={!selected || busy || loading}
            onClick={choose}
          >
            {busy && !progress ? "Preparando…" : "Usar imagen"}
            <WebsiteIcon name="check" size={15} />
          </button>
        </footer>
      </div>
    </dialog>,
    document.body,
  );
}
