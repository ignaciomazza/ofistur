"use client";
import { createWebsiteBackground } from "@/lib/websites/background";
import {
  copyWebsiteElement,
  createWebsitePasteCommand,
  websitePasteTarget,
} from "@/lib/websites/clipboard";
import { visitWebsiteElements } from "@/lib/websites/document";
import {
  createWebsiteElement,
  findWebsiteElement,
  websiteElementId,
} from "@/lib/websites/elements";
import {
  createWebsiteSection,
  WEBSITE_SECTIONS,
} from "@/lib/websites/sections";
import type {
  WebsiteCommand,
  WebsiteElement,
  WebsiteElementType,
  WebsiteMedia,
} from "@/types/websites";
import { useCallback, useEffect } from "react";
import type { WebsiteEditorSession } from "./useWebsiteEditorSession";
import type { WebsiteEditorWorkspace } from "./useWebsiteEditorWorkspace";
export function useWebsiteElementActions(
  {
    site,
    document,
    page,
    region,
    setRegion,
    selected,
    setSelectedId,
    regionElements,
    mediaTarget,
    setMediaTarget,
    clipboard,
    setClipboard,
    busy,
    setError,
    setNotice,
    setPageId,
    run,
  }: Pick<
    WebsiteEditorSession,
    | "site"
    | "document"
    | "page"
    | "region"
    | "setRegion"
    | "selected"
    | "setSelectedId"
    | "regionElements"
    | "mediaTarget"
    | "setMediaTarget"
    | "clipboard"
    | "setClipboard"
    | "busy"
    | "setError"
    | "setNotice"
    | "setPageId"
    | "run"
  >,
  {
    setMobilePanel,
    setPanel,
    canvasRef,
    focusText,
  }: Pick<
    WebsiteEditorWorkspace,
    "setMobilePanel" | "setPanel" | "canvasRef" | "focusText"
  >,
) {
  const add = (type: WebsiteElementType) => {
    if (!page) return;
    if (type === "image") {
      setMediaTarget({
        kind: "insert",
        pageId: page.id,
        region,
        parentId: selected?.type === "container" ? selected.id : null,
      });
      setMobilePanel(null);
      return;
    }
    const element = createWebsiteElement(type);
    run({
      type: "element.add",
      pageId: page.id,
      parentId: selected?.type === "container" ? selected.id : null,
      element,
    });
    if (type === "text" || type === "button") focusText(element.id, true);
    setMobilePanel(null);
  };

  const duplicate = () => {
    if (!selected || !page || !document) return;
    const newIds: Record<string, string> = {};
    const subtree = {
      ...document,
      shared: undefined,
      pages: [{ ...page, elements: [selected] }],
    };
    visitWebsiteElements(subtree, (e) => {
      newIds[e.id] = websiteElementId();
    });
    run({
      type: "element.duplicate",
      pageId: page.id,
      elementId: selected.id,
      newIds,
    });
  };

  const copySelection = useCallback(() => {
    if (!site || !document || !page || !selected || busy || mediaTarget)
      return false;
    const copy = copyWebsiteElement(
      site.id,
      document,
      page.id,
      region,
      selected.id,
    );
    if (!copy) return false;
    setClipboard(copy);
    setNotice(`Copiado: ${selected.label || "Elemento"}.`);
    setError("");
    return true;
  }, [
    site,
    document,
    page,
    selected,
    busy,
    mediaTarget,
    region,
    setClipboard,
    setNotice,
    setError,
  ]);

  const pasteSelection = useCallback(
    (inside = false) => {
      if (
        !site ||
        !document ||
        !page ||
        !clipboard ||
        busy ||
        mediaTarget ||
        (inside && selected?.type !== "container")
      )
        return false;
      try {
        const command = createWebsitePasteCommand({
          siteId: site.id,
          document,
          clipboard,
          target: websitePasteTarget(
            regionElements,
            page.id,
            region,
            selected?.id ?? null,
            inside,
          ),
        });
        if (!run(command)) return false;
        setPanel("structure");
        setMobilePanel(null);
        setNotice(`Se pegó «${clipboard.element.label || "Elemento"}».`);
        requestAnimationFrame(() => {
          const node = canvasRef.current?.querySelector<HTMLElement>(
            `[data-website-node="${command.element.id}"]`,
          );
          if (node?.getClientRects().length)
            node.scrollIntoView({ block: "nearest", inline: "nearest" });
        });
        return true;
      } catch (error) {
        setError(
          error instanceof Error
            ? error.message
            : "No se pudo pegar el elemento.",
        );
        return false;
      }
    },
    [
      site,
      document,
      page,
      clipboard,
      busy,
      mediaTarget,
      selected?.type,
      selected?.id,
      regionElements,
      region,
      run,
      setPanel,
      setMobilePanel,
      setNotice,
      canvasRef,
      setError,
    ],
  );

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.repeat ||
        event.defaultPrevented ||
        !(event.target instanceof Element)
      )
        return;
      const target = event.target;
      if (
        !target.closest("[data-website-editor]") ||
        target.closest(
          "input, textarea, select, [contenteditable], [data-website-text-toolbar]",
        )
      )
        return;
      const key = event.key.toLowerCase();
      if (key === "c" && !event.shiftKey && selected && !busy && !mediaTarget) {
        event.preventDefault();
        copySelection();
      } else if (
        key === "v" &&
        clipboard?.siteId === site?.id &&
        !busy &&
        !mediaTarget &&
        (!event.shiftKey || selected?.type === "container")
      ) {
        event.preventDefault();
        pasteSelection(event.shiftKey);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [
    copySelection,
    pasteSelection,
    selected,
    clipboard,
    site?.id,
    busy,
    mediaTarget,
  ]);

  const openSiteSettings = () => {
    setSelectedId(null);
    if (window.matchMedia("(max-width: 900px)").matches)
      setMobilePanel("right");
  };

  const move = (direction: -1 | 1) => {
    if (!selected || !page) return;
    const find = (
      items: WebsiteElement[],
      parentId: string | null,
    ): { parentId: string | null; index: number; count: number } | null => {
      const index = items.findIndex((i) => i.id === selected.id);
      if (index >= 0) return { parentId, index, count: items.length };
      for (const item of items)
        if (item.type === "container") {
          const result = find(item.children, item.id);
          if (result) return result;
        }
      return null;
    };
    const position = find(regionElements, null);
    if (
      !position ||
      position.index + direction < 0 ||
      position.index + direction >= position.count
    )
      return;
    run({
      type: "element.move",
      pageId: page.id,
      elementId: selected.id,
      parentId: position.parentId,
      index: position.index + (direction === 1 ? 2 : -1),
    });
  };

  const chooseImage = (media: WebsiteMedia) => {
    if (!mediaTarget || !document || busy) return false;
    const target = mediaTarget;
    let command: WebsiteCommand;
    if (target.kind === "insert") {
      const element = createWebsiteElement("image");
      if (element.type !== "image") return false;
      command = {
        type: "element.add",
        pageId: target.pageId,
        region: target.region,
        parentId: target.parentId,
        element: { ...element, assetId: media.id, alt: media.name },
      };
    } else {
      const element = findWebsiteElement(
        document,
        target.pageId,
        target.elementId,
        target.region,
      );
      if (
        !element ||
        (target.kind === "replace" && element.type !== "image") ||
        (target.kind === "background" && element.type !== "container")
      )
        return false;
      const updated: WebsiteElement =
        element.type === "container"
          ? {
              ...element,
              backgroundImage: {
                ...(element.backgroundImage ??
                  createWebsiteBackground(media.id)),
                assetId: media.id,
              },
            }
          : element.type === "image"
            ? { ...element, assetId: media.id, alt: element.alt || media.name }
            : element;
      command = {
        type: "element.update",
        pageId: target.pageId,
        region: target.region,
        element: updated,
      };
    }
    if (!run(command)) return false;
    setPageId(target.pageId);
    setRegion(target.region);
    setMediaTarget(null);
    return true;
  };

  const addSection = (presetKey: (typeof WEBSITE_SECTIONS)[number]["key"]) => {
    if (!document || !page || busy) return;
    const targetRegion =
      presetKey === "navigation"
        ? "header"
        : presetKey === "footer"
          ? "footer"
          : region;
    if (
      targetRegion !== "page" &&
      (presetKey === "navigation" || presetKey === "footer") &&
      document.shared?.[targetRegion].length
    ) {
      setRegion(targetRegion);
      setSelectedId(document.shared[targetRegion][0].id);
      setPanel("structure");
      return;
    }
    const element = createWebsiteSection(presetKey, document);
    if (
      run({
        type: "element.add",
        pageId: page.id,
        region: targetRegion,
        parentId: null,
        element,
      })
    ) {
      setRegion(targetRegion);
      setMobilePanel(null);
      requestAnimationFrame(() =>
        canvasRef.current
          ?.querySelector(`[data-website-element="${element.id}"]`)
          ?.scrollIntoView({
            block: "start",
            behavior: "smooth",
          }),
      );
    }
  };
  return {
    add,
    addSection,
    duplicate,
    copySelection,
    pasteSelection,
    openSiteSettings,
    move,
    chooseImage,
  };
}
export type WebsiteElementActions = ReturnType<typeof useWebsiteElementActions>;
