"use client";
import { useAuth } from "@/context/AuthContext";
import {
  createPackageContent,
  createPackageCopy,
  packageContentSchema,
  packagePath,
  packagePublicationIssues,
} from "@/lib/web-packages/content";
import type {
  WebPackageContent,
  WebPackageState,
  WebPackageSiteContext,
} from "@/types/webPackages";
import { WebsiteRequestError, websitesRequest } from "@/utils/websitesApi";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useWebsiteConfirmation } from "../useWebsiteConfirmation";
import type { PackagePatch } from "./types";
const snapshot = (content: WebPackageContent, slug: string) =>
  JSON.stringify({ content, slug });

export function useWebsitePackagesSession() {
  const { token } = useAuth();
  const router = useRouter();
  const { request: askDiscard, dialog: discardDialog } =
    useWebsiteConfirmation();
  const [editing, setEditing] = useState(false);
  const [site, setSite] = useState<WebPackageSiteContext | null>(null);
  const [selected, setSelected] = useState<WebPackageState>();
  const [content, setContent] = useState(createPackageContent),
    [slug, setSlug] = useState("");
  const [baseline, setBaseline] = useState(() =>
      snapshot(createPackageContent(), ""),
    ),
    [step, setStep] = useState(0);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [media, setMedia] = useState<"cover" | "gallery" | null>(null),
    [revision, setRevision] = useState("");
  const [conflict, setConflict] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const dirty = snapshot(content, slug) !== baseline;
  const parsed = packageContentSchema.safeParse(content),
    issues = parsed.success
      ? packagePublicationIssues(parsed.data)
      : parsed.error.issues.map((i) => i.message);
  const patch: PackagePatch = (key, value) =>
    setContent((c) => ({ ...c, [key]: value }));
  const choose = (item?: WebPackageState, force = false) => {
    if (!force && dirty) {
      askDiscard(() => choose(item, true));
      return false;
    }
    const next = item ? structuredClone(item.content) : createPackageContent();
    if (!item && site?.defaultContact.whatsapp)
      next.contact = { ...site.defaultContact };
    setContent(next);
    setSlug(item?.slug ?? "");
    setBaseline(snapshot(next, item?.slug ?? ""));
    setSelected(item);
    setStep(0);
    setRevision("");
    setError("");
    setConflict(false);
    setNotice("");
    setEditing(true);
    window.scrollTo({ top: 0 });
    return true;
  };
  const backToLibrary = () => {
    if (busy) return;
    const back = () => {
      choose(selected, true);
      setEditing(false);
    };
    if (dirty) askDiscard(back);
    else back();
  };
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    websitesRequest<{ website: WebPackageSiteContext | null }>(
      "/api/websites/packages/context",
      undefined,
      "GET",
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setSite(value.website);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token, loadAttempt]);
  useEffect(() => {
    if (!dirty) return;
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    const navigate = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>("a[href]")
          : null;
      if (!link || link.target === "_blank" || link.hasAttribute("download"))
        return;
      const target = new URL(link.href, window.location.href);
      if (
        target.origin !== window.location.origin ||
        (target.pathname === window.location.pathname &&
          target.search === window.location.search)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      askDiscard(() =>
        router.push(target.pathname + target.search + target.hash),
      );
    };
    document.addEventListener("click", navigate, true);
    return () => {
      window.removeEventListener("beforeunload", prevent);
      document.removeEventListener("click", navigate, true);
    };
  }, [dirty, askDiscard, router]);
  const action = async (
    kind: "save" | "publish" | "pause" | "archive" | "restore",
  ) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (kind === "save" && !parsed.success)
        throw Error(parsed.error.issues.map((i) => i.message).join(" "));
      const body =
        kind === "save"
          ? selected
            ? {
                action: "save",
                id: selected.id,
                expectedVersion: selected.version,
                content,
              }
            : { action: "create", slug, content }
          : {
              action: kind,
              id: selected?.id,
              expectedVersion: selected?.version,
              ...(kind === "restore" ? { revisionId: revision } : {}),
            };
      const result = await websitesRequest<{
        package: WebPackageState;
        selectedId: string;
      }>("/api/websites/packages?response=item", body);
      const next = result.package;
      setSelected(next);
      setContent(next.content);
      setSlug(next.slug);
      setBaseline(snapshot(next.content, next.slug));
      setNotice(
        kind === "save"
          ? "Borrador guardado. La versión pública conserva su información anterior."
          : kind === "publish"
            ? "Paquete publicado en el sitio local."
            : kind === "restore"
              ? "Revisión recuperada como borrador."
              : "Estado actualizado.",
      );
      setRevision("");
    } catch (e) {
      setConflict(
        e instanceof WebsiteRequestError && e.code === "revision-conflict",
      );
      setError(
        e instanceof Error ? e.message : "No se pudo completar la operación.",
      );
    } finally {
      setBusy(false);
    }
  };
  const duplicate = () => {
    if (!selected || dirty || busy) return;
    choose(undefined, true);
    const copy = createPackageCopy(selected.content, selected.slug);
    setContent(copy.content);
    setSlug(copy.slug);
  };
  const openPackage = async (id: string, confirmed = false) => {
    if (busy) return;
    if (dirty && !confirmed) {
      askDiscard(() => void openPackage(id, true));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await websitesRequest<{ package: WebPackageState }>(
        `/api/websites/packages/${id}`,
      );
      choose(result.package, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir el paquete.");
    } finally {
      setBusy(false);
    }
  };
  const reloadPackages = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (selected) {
        const result = await websitesRequest<{ package: WebPackageState }>(
          `/api/websites/packages/${selected.id}`,
        );
        choose(result.package, true);
      } else {
        choose(undefined, true);
        setEditing(false);
      }
    } catch (e) {
      if (e instanceof WebsiteRequestError && e.status === 404) {
        choose(undefined, true);
        setEditing(false);
        setNotice("El paquete ya no está disponible en tu agencia.");
      } else
        setError(
          e instanceof Error ? e.message : "No se pudo actualizar el paquete.",
        );
    } finally {
      setBusy(false);
    }
  };
  const preserveAsCopy = () => {
    const copy = createPackageCopy(content, slug);
    setContent(copy.content);
    setSlug(copy.slug);
    setSelected(undefined);
    setBaseline(snapshot(createPackageContent(), ""));
    setConflict(false);
    setError("");
    setNotice(
      "Tus cambios siguen en esta copia. Guardala como un paquete nuevo cuando quieras.",
    );
  };
  const publicHref =
    site && selected ? `${site.publicUrl}${packagePath(selected)}` : "";

  const retry = () => {
    setError("");
    setLoadAttempt((value) => value + 1);
  };

  return {
    editing,
    site,
    selected,
    content,
    slug,
    setSlug,
    step,
    setStep,
    loading,
    busy,
    error,
    notice,
    media,
    setMedia,
    revision,
    setRevision,
    conflict,
    dirty,
    issues,
    patch,
    choose,
    openPackage,
    backToLibrary,
    action,
    duplicate,
    reloadPackages,
    preserveAsCopy,
    publicHref,
    askDiscard,
    discardDialog,
    retry,
  };
}
