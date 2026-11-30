import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import {
  websiteAssetIds,
  websiteDocumentSchema,
  websitePublicationIssues,
} from "@/lib/websites/document";
import {
  websiteElementVisible,
  websiteHiddenAncestor,
  updateWebsiteVisibility,
  visitVisibleWebsiteElements,
} from "@/lib/websites/visibility";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";
import {
  websiteDragTree,
  websiteDropAtPoint,
  websiteKeyboardDrop,
  websiteDropAvailability,
  type WebsiteDragRect,
} from "@/lib/websites/drag-drop";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import { WebsiteStructure } from "@/components/websites/WebsiteStructure";
function fixture() {
  const doc = createWebsiteDocument("Visibilidad");
  const container = createWebsiteElement("container", "el_parent");
  if (container.type !== "container") throw Error("container expected");
  container.children = [
    createWebsiteElement("text", "el_one"),
    createWebsiteElement("text", "el_hidden"),
    createWebsiteElement("text", "el_three"),
  ];
  container.children[1].visibility = { desktop: true, mobile: false };
  doc.pages[0].elements = [container];
  return { doc, container, page: doc.pages[0] };
}
describe("website visibility by device", () => {
  it("keeps all previous elements visible and old documents unchanged", () => {
    const doc = createWebsiteDocument("Anterior");
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    for (const type of ["container", "text", "image", "button"] as const) {
      const node = createWebsiteElement(type);
      expect(websiteElementVisible(node, "desktop")).toBe(true);
      expect(websiteElementVisible(node, "mobile")).toBe(true);
    }
  });
  it("changes each device independently and allows hiding both without losing content, styles or children", () => {
    const { container } = fixture();
    const original = structuredClone(container);
    let node = updateWebsiteVisibility(container, "desktop", false);
    expect(node.visibility).toEqual({ desktop: false, mobile: true });
    node = updateWebsiteVisibility(node, "mobile", false);
    expect(node.visibility).toEqual({ desktop: false, mobile: false });
    node = updateWebsiteVisibility(node, "desktop", true);
    expect(node.visibility).toEqual({ desktop: true, mobile: false });
    expect({ ...node, visibility: undefined }).toEqual({
      ...container,
      visibility: undefined,
    });
    expect(container).toEqual(original);
  });
  it.each([
    null,
    { desktop: false },
    { desktop: "false", mobile: true },
    { desktop: true, mobile: 0 },
    { desktop: true, mobile: true, tablet: false },
  ])("rejects invalid visibility %j", (visibility) => {
    const { doc, container } = fixture();
    Object.assign(container, { visibility });
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it("finds inherited visibility without rewriting child flags", () => {
    const { doc, container } = fixture();
    container.visibility = { desktop: false, mobile: true };
    expect(
      websiteHiddenAncestor(doc.pages[0].elements, "el_one", "desktop"),
    ).toBe(container);
    expect(
      websiteHiddenAncestor(doc.pages[0].elements, "el_one", "mobile"),
    ).toBeNull();
    expect(
      websiteHiddenAncestor(doc.pages[0].elements, "el_hidden", "mobile"),
    ).toBeNull();
    expect(container.children[0].visibility).toBeUndefined();
    const desktop: string[] = [],
      mobile: string[] = [];
    visitVisibleWebsiteElements(doc.pages[0].elements, "desktop", (node) =>
      desktop.push(node.id),
    );
    visitVisibleWebsiteElements(doc.pages[0].elements, "mobile", (node) =>
      mobile.push(node.id),
    );
    expect(desktop).toEqual([]);
    expect(mobile).toEqual([container.id, "el_one", "el_three"]);
  });
  it("retains hidden rows in the structure with inherited status and working selection", () => {
    const { container } = fixture();
    container.visibility = { desktop: false, mobile: true };
    const html = renderToStaticMarkup(
      createElement(WebsiteStructure, {
        elements: [container],
        device: "desktop",
        selectedId: "el_one",
        onSelect: () => {},
      }),
    );
    expect(html).toContain('aria-label="Oculto en computadora"');
    expect(html).toContain('aria-label="Oculto por Contenedor"');
    expect(html.match(/aria-pressed=/g)).toHaveLength(4);
    expect(html).not.toContain("disabled");
  });
  it("emits collapsing display values for both views and does not mount editors inside a hidden parent", () => {
    const { doc, container } = fixture();
    container.visibility = { desktop: false, mobile: true };
    const html = renderToStaticMarkup(
      createElement(WebsiteRenderer, {
        document: doc,
        selectedId: "el_one",
        onSelect: () => {},
        textEditing: {
          device: "desktop",
          onDeviceChange: () => {},
          busy: false,
          onChange: () => {},
          onElementChange: () => {},
          onHistory: () => {},
          onEditingEnd: () => {},
        },
      }),
    );
    expect(html).toContain("--desktop-node-display:none");
    expect(html).toContain("--mobile-node-display:var(--mobile-display)");
    expect(html).not.toContain("contenteditable");
    expect(html).toContain('data-website-node="el_one"');
    expect(html).toContain("Escribí tu texto");
    const publicHtml = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: doc }),
    );
    expect(publicHtml).not.toContain('role="toolbar"');
  });
  it("uses a single shared visibility configuration on every page and keeps hidden asset references", () => {
    const { doc, container } = fixture();
    container.visibility = { desktop: true, mobile: false };
    const image = createWebsiteElement("image");
    if (image.type !== "image") throw Error("image expected");
    image.assetId = "00000000-0000-4000-a000-000000000001";
    container.children.push(image);
    doc.shared = { header: [container], footer: [] };
    doc.pages[0].elements = [];
    doc.pages.push({
      id: "pg_other",
      title: "Otra",
      path: "/otra",
      elements: [],
    });
    for (const page of doc.pages) {
      const html = renderToStaticMarkup(
        createElement(WebsiteRenderer, { document: doc, path: page.path }),
      );
      expect(html).toContain('data-website-node="el_parent"');
      expect(html).toContain("--mobile-node-display:none");
    }
    expect(websiteAssetIds(doc)).toEqual([image.assetId]);
  });
  it("validates content only on views where it is visible and detects links to hidden anchors", () => {
    const doc = createWebsiteDocument("Agencia");
    const draft = createWebsiteElement("container");
    if (draft.type !== "container") throw Error("container expected");
    draft.children = [
      createWebsiteElement("image"),
      createWebsiteElement("button"),
    ];
    draft.visibility = { desktop: false, mobile: false };
    doc.pages[0].elements.push(draft);
    expect(websitePublicationIssues(doc)).toEqual([]);
    draft.visibility.mobile = true;
    expect(websitePublicationIssues(doc)).toHaveLength(2);
    const hero = doc.pages[0].elements[0];
    if (hero.type !== "container") throw Error("container expected");
    const link = createWebsiteElement("button");
    if (link.type !== "button") throw Error("button expected");
    link.href = "#hidden-anchor";
    hero.children.push(link);
    draft.children = [];
    draft.anchor = "hidden-anchor";
    draft.visibility = { desktop: true, mobile: false };
    expect(websitePublicationIssues(doc)).toContain(
      "Botón: el ancla no está disponible en celular.",
    );
    link.visibility = { desktop: true, mobile: false };
    expect(websitePublicationIssues(doc)).toEqual([]);
  });
  it("preserves hidden children through updates, duplicate and undo/redo", () => {
    const { doc, container, page } = fixture();
    const original = structuredClone(doc);
    const changed = executeWebsiteCommand(doc, {
      type: "element.update",
      pageId: page.id,
      element: updateWebsiteVisibility(container, "desktop", false),
    });
    expect(changed.ok).toBe(true);
    expect(websiteDocumentSchema.parse(changed.document)).toEqual(
      changed.document,
    );
    const copy = executeWebsiteCommand(changed.document, {
      type: "element.duplicate",
      pageId: page.id,
      elementId: container.id,
      newIds: {
        el_parent: "el_copy",
        el_one: "el_a",
        el_hidden: "el_b",
        el_three: "el_c",
      },
    });
    expect(copy.ok).toBe(true);
    expect(copy.document.pages[0].elements[1].visibility).toEqual({
      desktop: false,
      mobile: true,
    });
    let history = websiteHistoryReducer(
      { past: [], present: doc, future: [] },
      { type: "commit", document: changed.document },
    );
    history = websiteHistoryReducer(history, { type: "undo" });
    expect(history.present).toEqual(original);
    history = websiteHistoryReducer(history, { type: "redo" });
    expect(history.present).toEqual(changed.document);
    expect(doc).toEqual(original);
  });
  it("maps pointer and keyboard destinations around hidden siblings to real document indices", () => {
    const { page, container } = fixture();
    const tree = websiteDragTree(page);
    const visible = (id: string) => id !== "el_hidden";
    const rect = (
      left: number,
      top: number,
      width: number,
      height: number,
    ): WebsiteDragRect => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    });
    const rects: Record<string, WebsiteDragRect> = {
      el_parent: rect(0, 0, 400, 400),
      el_one: rect(20, 20, 360, 60),
      el_three: rect(20, 120, 360, 60),
    };
    expect(
      websiteDropAtPoint({
        page,
        tree,
        hoveredId: container.id,
        point: { x: 100, y: 100 },
        rectOf: (id) => rects[id] ?? null,
        canvasWidth: 390,
        isVisible: visible,
      }),
    ).toEqual({ parentId: container.id, index: 2 });
    expect(
      websiteKeyboardDrop(
        page,
        tree,
        "el_one",
        { parentId: container.id, index: 0 },
        "ArrowDown",
        visible,
      ),
    ).toEqual({ parentId: container.id, index: 3 });
    expect(
      websiteKeyboardDrop(
        page,
        tree,
        "el_three",
        { parentId: container.id, index: 2 },
        "ArrowUp",
        visible,
      ),
    ).toEqual({ parentId: container.id, index: 0 });
    container.children = Array.from({ length: 40 }, (_, i) => ({
      ...createWebsiteElement("text", `el_full_${i}`),
      visibility: { desktop: false, mobile: false },
    }));
    page.elements.push(createWebsiteElement("text", "el_external"));
    expect(
      websiteDropAvailability(page, websiteDragTree(page), "el_external", {
        parentId: container.id,
        index: 40,
      }).valid,
    ).toBe(false);
  });
});
