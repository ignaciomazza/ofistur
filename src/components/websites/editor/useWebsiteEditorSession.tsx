"use client";
import { useAuth } from "@/context/AuthContext";
import { type WebsiteElementClipboard } from "@/lib/websites/clipboard";
import {
  executeWebsiteCommand,
  isWebsiteElementCommand,
} from "@/lib/websites/commands";
import { websitePublicationIssues } from "@/lib/websites/document";
import {
  findWebsiteElement,
  findWebsiteElementParent,
} from "@/lib/websites/elements";
import {
  websiteHistoryReducer,
  type WebsiteHistory,
} from "@/lib/websites/history";
import {
  WEBSITE_REGION_LABELS,
  websiteRegionElements,
} from "@/lib/websites/regions";
import type {
  WebsiteCommand,
  WebsiteDocument,
  WebsiteRegion,
  WebsiteState,
} from "@/types/websites";
import { loadWebsite, websitesRequest } from "@/utils/websitesApi";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWebsiteConfirmation } from "../useWebsiteConfirmation";
import type { WebsiteMediaTarget } from "./types";

export function useWebsiteEditorSession() {
  const { token } = useAuth();
  const { request: askDiscard, dialog: discardDialog } = useWebsiteConfirmation(
    "Hay cambios de diseño sin guardar. Podés seguir editando para conservarlos.",
  );
  const [site, setSite] = useState<WebsiteState | null>(null);
  const [history, setHistory] =
    useState<WebsiteHistory<WebsiteDocument> | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const [mediaTarget, setMediaTarget] = useState<WebsiteMediaTarget | null>(
    null,
  );
  const [region, setRegion] = useState<WebsiteRegion>("page");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<WebsiteElementClipboard | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadedToken = useRef<string | null>(null);
  const typingGroup = useRef<{ id: string; time: number } | null>(null);
  const document = history?.present;
  const page =
    document?.pages.find((p) => p.id === pageId) ?? document?.pages[0];
  const regionElements = useMemo(
    () =>
      document && page ? websiteRegionElements(document, page.id, region) : [],
    [document, page, region],
  );
  const activePage = useMemo(
    () =>
      page
        ? {
            ...page,
            id: `${page.id}_${region}`,
            title:
              region === "page" ? page.title : WEBSITE_REGION_LABELS[region],
            elements: regionElements,
          }
        : null,
    [page, region, regionElements],
  );
  const selected =
    document && page && selectedId
      ? findWebsiteElement(document, page.id, selectedId, region)
      : null;
  const parent =
    selected && page
      ? findWebsiteElementParent(regionElements, selected.id)
      : null;
  const mediaElement =
    document && mediaTarget && mediaTarget.kind !== "insert"
      ? findWebsiteElement(
          document,
          mediaTarget.pageId,
          mediaTarget.elementId,
          mediaTarget.region,
        )
      : null;
  const dirty = useMemo(
    () =>
      Boolean(
        document &&
          site &&
          JSON.stringify(document) !== JSON.stringify(site.document),
      ),
    [document, site],
  );
  const issues = useMemo(
    () =>
      document
        ? websitePublicationIssues(
            document,
            new Set(
              (site?.packages ?? [])
                .filter((p) => p.status === "PUBLISHED")
                .map((p) => `/viajes/${p.slug}`),
            ),
          )
        : [],
    [document, site?.packages],
  );
  const draftIsPublished = Boolean(
    site?.isPublished &&
      site.revisions.some(
        (revision) => revision.isDraft && revision.isPublished,
      ),
  );

  const replace = useCallback((state: WebsiteState | null) => {
    setClipboard((current) => (current?.siteId === state?.id ? current : null));
    typingGroup.current = null;
    setSite(state);
    setHistory(
      state ? { past: [], present: state.document, future: [] } : null,
    );
    setSelectedId(null);
    setRegion("page");
    setPageId(state?.document.pages[0]?.id ?? null);
  }, []);

  useEffect(() => {
    if (!token || loadedToken.current === token) return;
    const controller = new AbortController();
    loadWebsite(controller.signal)
      .then((state) => {
        if (!controller.signal.aborted) {
          loadedToken.current = token;
          replace(state);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token, replace]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const run = useCallback(
    (command: WebsiteCommand, typing = false) => {
      if (!history || busy) return false;
      const result = executeWebsiteCommand(
        history.present,
        isWebsiteElementCommand(command)
          ? { ...command, region: command.region ?? region }
          : command,
      );
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      const now = Date.now();
      const group =
        typing && command.type === "text.update" ? command.elementId : null;
      const merge = Boolean(
        group &&
          typingGroup.current?.id === group &&
          now - typingGroup.current.time < 1200,
      );
      typingGroup.current = group ? { id: group, time: now } : null;
      setHistory(
        websiteHistoryReducer(history, {
          type: "commit",
          document: result.document,
          merge,
        }),
      );
      if (result.selectedId) setSelectedId(result.selectedId);
      else if (command.type === "element.remove") setSelectedId(null);
      setError("");
      if (command.type === "shared.promote") {
        setRegion(command.region);
        setNotice(
          `${WEBSITE_REGION_LABELS[command.region]} ${command.region === "header" ? "compartida" : "compartido"} en todas las páginas.${result.removedCopies ? ` Se unificaron ${result.removedCopies} copias idénticas.` : ""}`,
        );
      } else setNotice("");
      return true;
    },
    [history, busy, region],
  );

  const navigateHistory = useCallback(
    (direction: "undo" | "redo") => {
      if (!history || busy) return;
      typingGroup.current = null;
      const next = websiteHistoryReducer(history, { type: direction });
      setHistory(next);
      setSelectedId(null);
      if (
        region !== "page" &&
        history.present.shared?.[region].length &&
        !next.present.shared?.[region].length
      )
        setRegion("page");
      setNotice("");
    },
    [history, busy, region],
  );
  const mutate = async (
    action: "save" | "publish" | "unpublish" | "restore",
    revisionId?: string,
    confirmed = false,
  ) => {
    if (!site || !document || busy) return;
    typingGroup.current = null;
    if (action === "restore" && dirty && !confirmed) {
      askDiscard(() => void mutate(action, revisionId, true));
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await websitesRequest<{ website: WebsiteState }>(
        "/api/websites",
        {
          action,
          expectedVersion: site.version,
          ...(action === "save" ? { document } : {}),
          ...(action === "restore" ? { revisionId } : {}),
        },
        "PATCH",
      );
      if (action === "restore") replace(response.website);
      else setSite(response.website);
      setNotice(
        {
          save: "Borrador guardado.",
          publish: "Tu sitio ya está publicado.",
          unpublish: "El sitio dejó de estar disponible al público.",
          restore: "Revisión recuperada como nuevo borrador.",
        }[action],
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo completar la operación.",
      );
    } finally {
      setBusy(false);
    }
  };

  const reload = async (confirmed = false) => {
    if (busy) return;
    if (dirty && !confirmed) {
      askDiscard(() => void reload(true));
      return;
    }
    setBusy(true);
    try {
      replace(await loadWebsite());
      setError("");
      setNotice("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo recargar.");
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      replace(
        (await websitesRequest<{ website: WebsiteState }>("/api/websites", {}))
          .website,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo crear el sitio.");
    } finally {
      setBusy(false);
    }
  };

  return {
    site,
    document,
    history,
    page,
    pageId,
    setPageId,
    region,
    setRegion,
    selected,
    setSelectedId,
    parent,
    regionElements,
    activePage,
    mediaTarget,
    setMediaTarget,
    mediaElement,
    clipboard,
    setClipboard,
    loading,
    busy,
    error,
    setError,
    notice,
    setNotice,
    dirty,
    issues,
    draftIsPublished,
    typingGroup,
    run,
    navigateHistory,
    mutate,
    reload,
    create,
    askDiscard,
    discardDialog,
  };
}
export type WebsiteEditorSession = ReturnType<typeof useWebsiteEditorSession>;
export type ReadyWebsiteEditorSession = WebsiteEditorSession & {
  [K in "site" | "document" | "history" | "page"]: NonNullable<
    WebsiteEditorSession[K]
  >;
};
