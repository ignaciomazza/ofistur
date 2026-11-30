"use client";
import { findWebsiteElement } from "@/lib/websites/elements";
import { useMemo } from "react";
import { WebsiteRenderer } from "../WebsiteRenderer";
import { useWebsiteCanvasDrag } from "../useWebsiteCanvasDrag";
import type { WebsiteEditorSession } from "./useWebsiteEditorSession";
import type { WebsiteEditorWorkspace } from "./useWebsiteEditorWorkspace";
export function useWebsiteEditorCanvas(
  {
    document,
    page,
    site,
    activePage,
    selected,
    region,
    setRegion,
    setSelectedId,
    busy,
    mediaTarget,
    run,
    navigateHistory,
    typingGroup,
  }: Pick<
    WebsiteEditorSession,
    | "document"
    | "page"
    | "site"
    | "activePage"
    | "selected"
    | "region"
    | "setRegion"
    | "setSelectedId"
    | "busy"
    | "mediaTarget"
    | "run"
    | "navigateHistory"
    | "typingGroup"
  >,
  {
    mobile,
    setMobile,
    setPanel,
    setMobilePanel,
    regionRef,
    focusText,
  }: Pick<
    WebsiteEditorWorkspace,
    | "mobile"
    | "setMobile"
    | "setPanel"
    | "setMobilePanel"
    | "regionRef"
    | "focusText"
  >,
) {
  const drag = useWebsiteCanvasDrag({
    device: mobile ? "mobile" : "desktop",
    page: activePage,
    canvasRef: regionRef,
    selectedId: selected?.id ?? null,
    busy: busy || Boolean(mediaTarget),
    onSelect: setSelectedId,
    onMove: (elementId, drop) =>
      page
        ? run({ type: "element.move", pageId: page.id, elementId, ...drop })
        : false,
  });
  const canvasContent = useMemo(
    () =>
      !document || !page ? null : (
        <WebsiteRenderer
          desktopPreview={!mobile}
          document={document}
          packages={site?.packages}
          canonicalBaseUrl={
            site?.publicUrl
              ? new URL(site.publicUrl, window.location.origin).href
              : ""
          }
          path={page.path}
          editableRegion={region}
          regionRef={regionRef}
          onRegionSelect={(nextRegion, id) => {
            if (!busy) {
              setRegion(nextRegion);
              setSelectedId(id ?? null);
              setPanel("structure");
              const target = id
                ? findWebsiteElement(document, page.id, id, nextRegion)
                : null;
              if (
                target &&
                (target.type === "text" || target.type === "button")
              )
                focusText(target.id);
            }
          }}
          onInsert={() => {
            setPanel("insert");
            setMobilePanel("left");
          }}
          selectedId={selected?.id}
          draggingId={drag.draggingId}
          onElementPointerDown={drag.onPointerDown}
          onSelect={(id) => {
            if (!busy) setSelectedId(id);
          }}
          textEditing={{
            device: mobile ? "mobile" : "desktop",
            onDeviceChange: (device) => setMobile(device === "mobile"),
            busy,
            onChange: (elementId, value) =>
              run(
                { type: "text.update", pageId: page.id, elementId, ...value },
                true,
              ),
            onElementChange: (element) =>
              run({ type: "element.update", pageId: page.id, element }),
            onHistory: navigateHistory,
            onEditingEnd: () => {
              typingGroup.current = null;
            },
          }}
        />
      ),
    [
      document,
      page,
      mobile,
      site?.packages,
      site?.publicUrl,
      region,
      regionRef,
      selected?.id,
      drag.draggingId,
      drag.onPointerDown,
      busy,
      navigateHistory,
      setRegion,
      setSelectedId,
      setPanel,
      focusText,
      setMobilePanel,
      setMobile,
      run,
      typingGroup,
    ],
  );

  return { drag, canvasContent };
}
