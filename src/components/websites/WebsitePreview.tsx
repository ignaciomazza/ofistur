"use client";
import { WebsiteSelect } from "./WebsiteSelect";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import type { WebsiteState } from "@/types/websites";
import { loadWebsite } from "@/utils/websitesApi";
import { WebsiteDeviceSwitch } from "./WebsiteControls";
import { WebsiteSharePreview } from "./WebsiteSharePreview";
import { WebsiteRenderer } from "./WebsiteRenderer";
import styles from "./WebsiteEditor.module.css";

export function WebsitePreview() {
  const { token } = useAuth();
  const [site, setSite] = useState<WebsiteState | null>(null);
  const [mobile, setMobile] = useState(false);
  const [destination, setDestination] = useState({
    path: "/",
    anchor: "",
    sequence: 0,
  });
  const { path } = destination;
  const [previewPackageId, setPreviewPackageId] = useState("");
  const canvasRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const navigate = (target: string) => {
    const url = new URL(target, `https://preview.invalid${path}`);
    if (
      !site ||
      (!site.document.pages.some((page) => page.path === url.pathname) &&
        !site.packages?.some((p) => `/viajes/${p.slug}` === url.pathname))
    ) {
      setError("La página enlazada todavía no está creada.");
      return;
    }
    setError("");
    setDestination((current) => ({
      path: url.pathname,
      anchor: url.hash.slice(1),
      sequence: current.sequence + 1,
    }));
  };
  useEffect(() => {
    const canvas = canvasRef.current;
    const bar = barRef.current;
    if (!site || !canvas || !bar) return;
    const measure = () => {
      canvas.style.setProperty(
        "--website-sticky-top",
        `${bar.getBoundingClientRect().height}px`,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      canvas.style.removeProperty("--website-sticky-top");
    };
  }, [site]);
  useEffect(() => {
    if (!site) return;
    if (!destination.anchor) {
      window.scrollTo({ top: 0 });
      return;
    }
    const target = Array.from(
      canvasRef.current?.querySelectorAll<HTMLElement>("[id]") ?? [],
    ).find((node) => node.id === destination.anchor);
    target?.scrollIntoView({ block: "start" });
  }, [destination, site]);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    loadWebsite(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setSite(value);
          const params = new URLSearchParams(window.location.search);
          setMobile(params.get("device") === "mobile");
          const requested = params.get("package");
          const item = value?.packages?.find((p) => p.id === requested);
          if (
            requested &&
            (!item ||
              !value?.document.pages.some((page) => page.packageTemplate))
          ) {
            setSite(null);
            setError(
              item
                ? "Agregá una ficha de paquetes al diseño para revisar esta propuesta."
                : "El paquete solicitado no está disponible. Volvé a Paquetes para revisar su estado.",
            );
            return;
          }
          if (item)
            setDestination({
              path: `/viajes/${item.slug}`,
              anchor: "",
              sequence: 0,
            });
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token]);
  return (
    <div className={styles.preview}>
      <div ref={barRef} className={styles.previewBar}>
        <div className={styles.previewContext}>
          <a href="/websites">← Volver al editor</a>
          <span>
            {site?.packages?.some((p) => p.status === "DRAFT")
              ? "Vista previa · Incluye paquetes en borrador"
              : "Vista previa del borrador guardado"}
          </span>
        </div>
        {site && (
          <>
            <WebsiteDeviceSwitch mobile={mobile} onChange={setMobile} preview />
            <div className={styles.previewPages}>
              <WebsiteSelect
                aria-label="Página de vista previa"
                value={path}
                onValueChange={(nextValue) => navigate(nextValue)}
              >
                {site.packages?.map((p) => (
                  <option key={p.id} value={`/viajes/${p.slug}`}>
                    Paquete · {p.content.title}
                  </option>
                ))}
                {site.document.pages.map((p) => (
                  <option key={p.id} value={p.path}>
                    {p.title}
                  </option>
                ))}
              </WebsiteSelect>
              {site.document.pages.find((p) => p.packageTemplate)?.path ===
                path && (
                <WebsiteSelect
                  aria-label="Paquete de vista previa"
                  value={previewPackageId || site.packages?.[0]?.id || ""}
                  onValueChange={(nextValue) => setPreviewPackageId(nextValue)}
                >
                  {site.packages?.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.content.title}
                    </option>
                  ))}
                </WebsiteSelect>
              )}
              {site.canPublish && (
                <WebsiteSharePreview version={site.version} />
              )}
            </div>
          </>
        )}
      </div>
      {error && (
        <p className={styles.message} role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p className={styles.empty} role="status">
          Cargando vista previa…
        </p>
      ) : site ? (
        <div
          className={styles.previewCanvas}
          data-mobile={mobile}
          ref={canvasRef}
        >
          <WebsiteRenderer
            document={site.document}
            packages={site.packages}
            includeDraftPackages
            previewPackageId={previewPackageId}
            canonicalBaseUrl={
              new URL(site.publicUrl, window.location.origin).href
            }
            path={path}
            onNavigate={navigate}
          />
        </div>
      ) : (
        !error && (
          <p className={styles.empty}>Primero creá tu sitio desde el editor.</p>
        )
      )}
    </div>
  );
}
