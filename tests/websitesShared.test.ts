import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createWebsiteDocument,
  createWebsiteElement,
  findWebsiteElement,
} from "@/lib/websites/elements";
import { createWebsiteSection } from "@/lib/websites/sections";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import {
  websiteDocumentSchema,
  websitePublicationIssues,
  websiteAssetIds,
  visitWebsiteElements,
} from "@/lib/websites/document";
import { websiteHistoryReducer } from "@/lib/websites/history";
import { websitePageElements } from "@/lib/websites/regions";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import type { WebsiteDocument, WebsiteCommand } from "@/types/websites";

function fixture() {
  const doc = createWebsiteDocument("Agencia");
  doc.pages = ["/", "/viajes", "/equipo"].map((path, index) => ({
    id: `pg_${index}`,
    title: `Página ${index}`,
    path,
    elements: [
      createWebsiteSection("navigation", doc),
      createWebsiteElement("text"),
      createWebsiteSection("footer", doc),
    ],
  }));
  // Match all three menus, as the editor would after creating every page first.
  for (const page of doc.pages)
    page.elements = [
      createWebsiteSection("navigation", doc),
      page.elements[1],
      createWebsiteSection("footer", doc),
    ];
  return doc;
}
function apply(doc: WebsiteDocument, command: WebsiteCommand) {
  const result = executeWebsiteCommand(doc, command);
  if (!result.ok) throw Error(result.error);
  return result;
}
function sharedFixture() {
  let doc = fixture();
  for (const region of ["header", "footer"] as const)
    doc = apply(doc, {
      type: "shared.promote",
      pageId: doc.pages[0].id,
      elementId:
        doc.pages[0].elements[
          region === "header" ? 0 : doc.pages[0].elements.length - 1
        ].id,
      region,
    }).document;
  return doc;
}

describe("shared website header and footer", () => {
  it("keeps previous documents valid and renders them without adding shared content", () => {
    const doc = createWebsiteDocument("Original");
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    expect(
      renderToStaticMarkup(createElement(WebsiteRenderer, { document: doc })),
    ).not.toContain('data-website-region="header"');
  });
  it("promotes one section and removes identical boundary copies only, preserving identities and the original", () => {
    const doc = fixture();
    const source = doc.pages[0].elements[0];
    const result = apply(doc, {
      type: "shared.promote",
      pageId: doc.pages[0].id,
      elementId: source.id,
      region: "header",
    });
    expect(result.removedCopies).toBe(2);
    expect(result.document.shared?.header[0]).toEqual(source);
    expect(result.document.pages.every((p) => p.elements.length === 2)).toBe(
      true,
    );
    expect(doc.pages.every((p) => p.elements.length === 3)).toBe(true);
  });
  it("preserves differing copies and matching content away from the selected boundary", () => {
    const doc = fixture();
    doc.pages[1].elements[0].appearance.background = "#ffffff";
    const copy = doc.pages[2].elements.shift()!;
    doc.pages[2].elements.splice(1, 0, copy);
    const result = apply(doc, {
      type: "shared.promote",
      pageId: doc.pages[0].id,
      elementId: doc.pages[0].elements[0].id,
      region: "header",
    });
    expect(result.removedCopies).toBe(0);
    expect(result.document.pages[1].elements).toEqual(doc.pages[1].elements);
    expect(result.document.pages[2].elements).toEqual(doc.pages[2].elements);
  });
  it("edits shared text once and renders it before/after content on all existing and newly added pages", () => {
    let doc = sharedFixture();
    const header = doc.shared!.header[0];
    const footer = doc.shared!.footer[0];
    if (header.type !== "container" || footer.type !== "container")
      throw Error("container expected");
    doc = apply(doc, {
      type: "text.update",
      pageId: doc.pages[1].id,
      elementId: header.children[0].id,
      text: "Marca compartida",
      region: "header",
    }).document;
    doc = apply(doc, {
      type: "text.update",
      pageId: doc.pages[2].id,
      elementId: footer.children[2].id,
      text: "Pie compartido",
      region: "footer",
    }).document;
    doc = apply(doc, {
      type: "page.add",
      page: {
        id: "pg_new",
        path: "/nueva",
        title: "Nueva",
        elements: [createWebsiteElement("text")],
      },
    }).document;
    for (const page of doc.pages) {
      const html = renderToStaticMarkup(
        createElement(WebsiteRenderer, { document: doc, path: page.path }),
      );
      expect(html.match(/Marca compartida/g)).toHaveLength(1);
      expect(html.match(/Pie compartido/g)).toHaveLength(1);
      expect(html.indexOf('data-website-region="header"')).toBeLessThan(
        html.indexOf('data-website-region="page"'),
      );
      expect(html.indexOf('data-website-region="footer"')).toBeGreaterThan(
        html.indexOf('data-website-region="page"'),
      );
    }
    expect(doc.pages.every((p) => p.elements.length === 1)).toBe(true);
    expect(websitePublicationIssues(doc)).toEqual([]);
  });
  it("supports undo and redo of promotion and shared edits as whole-site operations", () => {
    const doc = fixture();
    const promoted = apply(doc, {
      type: "shared.promote",
      pageId: doc.pages[0].id,
      elementId: doc.pages[0].elements[0].id,
      region: "header",
    }).document;
    const history = websiteHistoryReducer(
      { past: [], present: doc, future: [] },
      { type: "commit", document: promoted },
    );
    const undone = websiteHistoryReducer(history, { type: "undo" });
    expect(undone.present).toEqual(doc);
    expect(websiteHistoryReducer(undone, { type: "redo" }).present).toEqual(
      promoted,
    );
  });
  it("scopes mutations and moves, rejecting cross-region destinations and replacement of an existing shared slot", () => {
    const doc = sharedFixture();
    const page = doc.pages[0];
    const root = doc.shared!.header[0];
    for (const command of [
      { type: "element.remove", pageId: page.id, elementId: root.id },
      {
        type: "element.move",
        pageId: page.id,
        elementId: page.elements[0].id,
        parentId: root.id,
        index: 0,
      },
      {
        type: "shared.promote",
        pageId: page.id,
        elementId: page.elements[0].id,
        region: "header",
      },
    ] as WebsiteCommand[]) {
      const result = executeWebsiteCommand(doc, command);
      expect(result.ok).toBe(false);
      expect(result.document).toBe(doc);
    }
    const node = createWebsiteElement("text");
    const added = apply(doc, {
      type: "element.add",
      pageId: page.id,
      parentId: root.id,
      element: node,
      region: "header",
    }).document;
    expect(findWebsiteElement(added, page.id, node.id, "header")).toEqual(node);
    const moved = apply(added, {
      type: "element.move",
      pageId: page.id,
      elementId: node.id,
      parentId: null,
      index: 1,
      region: "header",
    }).document;
    expect(moved.shared!.header[1].id).toBe(node.id);
    expect(moved.pages).toEqual(doc.pages);
  });
  it("updates shared navigation when a page address changes and retains shared content after removing a page", () => {
    const doc = sharedFixture();
    const renamed = apply(doc, {
      type: "page.update",
      pageId: doc.pages[1].id,
      title: "Destinos",
      path: "/destinos",
    }).document;
    const links: string[] = [];
    visitWebsiteElements(renamed, (e) => {
      if (e.type === "button") links.push(e.href);
    });
    expect(links).toContain("/destinos");
    expect(links).not.toContain("/viajes");
    const removed = apply(renamed, {
      type: "page.remove",
      pageId: doc.pages[2].id,
    }).document;
    expect(removed.shared).toEqual(renamed.shared);
  });
  it("counts stored shared nodes once and enforces IDs, anchors, limits and hostile nesting across every region", () => {
    const doc = sharedFixture();
    doc.shared!.header[0].anchor = "brand";
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    const collision = structuredClone(doc);
    collision.pages[1].elements[0].anchor = "brand";
    expect(websiteDocumentSchema.safeParse(collision).success).toBe(false);
    const ids = structuredClone(doc);
    ids.pages[0].elements[0].id = ids.shared!.header[0].id;
    expect(websiteDocumentSchema.safeParse(ids).success).toBe(false);
    const root = createWebsiteElement("container");
    let node = root;
    for (let i = 0; i < 600; i++) {
      const child = createWebsiteElement("container");
      if (node.type === "container") node.children.push(child);
      node = child;
    }
    expect(
      websiteDocumentSchema.safeParse({
        shared: { header: [root], footer: [] },
      }).success,
    ).toBe(false);
    const oversized = structuredClone(doc);
    oversized.shared!.footer = Array.from({ length: 41 }, () =>
      createWebsiteElement("text"),
    );
    expect(websiteDocumentSchema.safeParse(oversized).success).toBe(false);
  });
  it("counts shared trees once across twelve pages and rejects a total above 400", () => {
    const doc = createWebsiteDocument("Agencia");
    doc.pages = Array.from({ length: 12 }, (_, index) => ({
      id: `pg_${index}`,
      title: `Página ${index}`,
      path: index ? `/pagina-${index}` : "/",
      elements: Array.from({ length: 22 }, () => createWebsiteElement("text")),
    }));
    const branch = () => ({
      ...createWebsiteElement("container"),
      type: "container" as const,
      children: Array.from({ length: 20 }, () => createWebsiteElement("text")),
    });
    doc.shared = {
      header: Array.from({ length: 3 }, branch),
      footer: Array.from({ length: 3 }, branch),
    };
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    doc.shared.header.push(
      ...Array.from({ length: 11 }, () => createWebsiteElement("text")),
    );
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it("resolves shared media and anchors in each page, and rejects a shared local link missing from any page", () => {
    const doc = sharedFixture();
    const asset = "00000000-0000-4000-a000-000000000001";
    doc.shared!.header.push({
      ...createWebsiteElement("image"),
      type: "image",
      assetId: asset,
      alt: "Marca",
    });
    doc.shared!.footer[0].anchor = "final";
    doc.shared!.header.push({
      ...createWebsiteElement("button"),
      type: "button",
      text: "Final",
      href: "#final",
    });
    expect(websiteAssetIds(doc)).toEqual([asset]);
    expect(websitePublicationIssues(doc)).toEqual([]);
    doc.shared!.header.push({
      ...createWebsiteElement("button"),
      type: "button",
      text: "Consulta",
      href: "#solo-inicio",
    });
    doc.pages[0].elements[0].anchor = "solo-inicio";
    expect(websitePublicationIssues(doc)).toContain(
      "Botón: el ancla no existe en esta página.",
    );
    expect(websitePageElements(doc, doc.pages[0].id)[0]).toBe(
      doc.shared!.header[0],
    );
  });
});
