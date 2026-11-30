import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import {
  isSafeWebsiteHref,
  websiteAssetIds,
  websiteDocumentSchema,
  websitePublicationIssues,
} from "@/lib/websites/document";
import { websiteHistoryReducer } from "@/lib/websites/history";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import type { WebsiteElement } from "@/types/websites";

describe("website document and operations", () => {
  it("creates an agency-neutral starter accepted for publishing", () => {
    const doc = createWebsiteDocument("Agencia de prueba");
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    expect(websitePublicationIssues(doc)).toEqual([]);
    expect(JSON.stringify(doc)).toContain("Agencia de prueba");
    expect(JSON.stringify(doc)).not.toMatch(/mupu|velume|victoria/i);
  });

  it("rejects duplicate identities and colliding page paths", () => {
    const doc = createWebsiteDocument("Agencia");
    doc.pages.push({ ...doc.pages[0], id: "pg_another" });
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });

  it("bounds hostile nesting before recursive parsing", () => {
    const doc = createWebsiteDocument("Agencia");
    let node = createWebsiteElement("container");
    doc.pages[0].elements = [node];
    for (let i = 0; i < 600; i++) {
      const child = createWebsiteElement("container");
      if (node.type === "container") node.children.push(child);
      node = child;
    }
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });

  it("permits incomplete image and link drafts, but blocks publication", () => {
    const doc = createWebsiteDocument("Agencia");
    doc.pages[0].elements.push(
      createWebsiteElement("image"),
      createWebsiteElement("button"),
    );
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    expect(websitePublicationIssues(doc)).toHaveLength(2);
  });

  it("rejects oversized raw child arrays without overflowing the parser", () => {
    const malformed = {
      pages: [{ elements: Array.from({ length: 100000 }, () => ({})) }],
    };
    expect(websiteDocumentSchema.safeParse(malformed).success).toBe(false);
  });

  it("allows removing a secondary page with undo, while preserving the homepage", () => {
    const doc = createWebsiteDocument("Agencia");
    const added = executeWebsiteCommand(doc, {
      type: "page.add",
      page: {
        id: "pg_contact",
        title: "Contacto",
        path: "/contacto",
        elements: [],
      },
    });
    expect(added.ok).toBe(true);
    const removed = executeWebsiteCommand(added.document, {
      type: "page.remove",
      pageId: "pg_contact",
    });
    expect(removed.ok).toBe(true);
    expect(removed.document.pages).toHaveLength(1);
    expect(
      executeWebsiteCommand(doc, {
        type: "page.remove",
        pageId: doc.pages[0].id,
      }).ok,
    ).toBe(false);
    const history = websiteHistoryReducer(
      { past: [], present: added.document, future: [] },
      { type: "commit", document: removed.document },
    );
    expect(
      websiteHistoryReducer(history, { type: "undo" }).present.pages,
    ).toHaveLength(2);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,test",
    "//evil.example",
    "/\\evil.example",
    "/%2fevil.example",
    "https://user:pass@example.com",
  ])("never activates unsafe destination %s", (href) => {
    expect(isSafeWebsiteHref(href)).toBe(false);
  });

  it("keeps partially entered links in drafts and rejects missing targets at publish", () => {
    const doc = createWebsiteDocument("Agencia");
    const button = {
      ...createWebsiteElement("button"),
      type: "button" as const,
      text: "Link",
      href: "htt",
    };
    doc.pages[0].elements.push(button);
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    expect(websitePublicationIssues(doc)).not.toHaveLength(0);
    button.href = "/missing";
    expect(
      websitePublicationIssues(doc).some((i) => i.includes("destino")),
    ).toBe(true);
    button.href = "/#missing";
    expect(websitePublicationIssues(doc).some((i) => i.includes("ancla"))).toBe(
      true,
    );
    button.href = "/#consultas";
    expect(websitePublicationIssues(doc)).toEqual([]);
  });

  it("rejects moving a container into its own descendant without mutating input", () => {
    const doc = createWebsiteDocument("Agencia");
    const parent = createWebsiteElement("container");
    const child = createWebsiteElement("container");
    if (parent.type === "container") parent.children = [child];
    doc.pages[0].elements = [parent];
    const before = structuredClone(doc);
    const result = executeWebsiteCommand(doc, {
      type: "element.move",
      pageId: doc.pages[0].id,
      elementId: parent.id,
      parentId: child.id,
      index: 0,
    });
    expect(result.ok).toBe(false);
    expect(result.document).toBe(doc);
    expect(doc).toEqual(before);
  });

  it("duplicates a whole subtree with new IDs and independent nested values", () => {
    const doc = createWebsiteDocument("Agencia");
    const original = doc.pages[0].elements[0];
    const newIds: Record<string, string> = {};
    const ids = (item: WebsiteElement) => {
      newIds[item.id] = `el_copy_${Object.keys(newIds).length}`;
      if (item.type === "container") item.children.forEach(ids);
    };
    ids(original);
    const result = executeWebsiteCommand(doc, {
      type: "element.duplicate",
      pageId: doc.pages[0].id,
      elementId: original.id,
      newIds,
    });
    expect(result.ok).toBe(true);
    expect(result.document.pages[0].elements[1].id).toBe(newIds[original.id]);
    expect(result.document.pages[0].elements[0]).not.toBe(original);
    expect(doc.pages[0].elements).toHaveLength(2);
    expect(websiteDocumentSchema.safeParse(result.document).success).toBe(true);
  });

  it("preserves children when an inspector attempts structural replacement", () => {
    const doc = createWebsiteDocument("Agencia");
    const parent = doc.pages[0].elements[0];
    if (parent.type !== "container") throw new Error("Expected container");
    const result = executeWebsiteCommand(doc, {
      type: "element.update",
      pageId: doc.pages[0].id,
      element: { ...parent, children: [], label: "Nuevo nombre" },
    });
    expect(result.ok).toBe(true);
    const updated = result.document.pages[0].elements[0];
    expect(updated.type === "container" && updated.children).toEqual(
      parent.children,
    );
  });

  it("moves nodes across containers with stable identity, then undoes and redoes", () => {
    const doc = createWebsiteDocument("Agencia");
    const [parent, target] = doc.pages[0].elements;
    if (parent.type !== "container" || target.type !== "container")
      throw new Error("Expected containers");
    const child = parent.children[0];
    const result = executeWebsiteCommand(doc, {
      type: "element.move",
      pageId: doc.pages[0].id,
      elementId: child.id,
      parentId: target.id,
      index: 0,
    });
    expect(result.ok).toBe(true);
    const moved = result.document.pages[0].elements[1];
    expect(moved.type === "container" && moved.children[0].id).toBe(child.id);
    const saved = websiteHistoryReducer(
      { past: [], present: doc, future: [] },
      { type: "commit", document: result.document },
    );
    const undone = websiteHistoryReducer(saved, { type: "undo" });
    expect(undone.present).toBe(doc);
    expect(websiteHistoryReducer(undone, { type: "redo" }).present).toBe(
      result.document,
    );
  });

  it("uses one renderer for escaped text, tenant-specific media and safe public navigation", () => {
    const doc = createWebsiteDocument("Agencia");
    const imageId = crypto.randomUUID();
    doc.pages[0].elements.push(
      {
        ...createWebsiteElement("image"),
        type: "image",
        assetId: imageId,
        alt: "Imagen de prueba",
      },
      {
        ...createWebsiteElement("text"),
        type: "text",
        text: "<script>alert(1)</script>",
        tag: "p",
      },
    );
    const publicHtml = renderToStaticMarkup(
      createElement(WebsiteRenderer, {
        document: doc,
        mediaBasePath: "/public/site/media",
      }),
    );
    const editorHtml = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: doc, onSelect: () => {} }),
    );
    expect(publicHtml).toContain(`src="/public/site/media/${imageId}"`);
    expect(publicHtml).toContain("&lt;script&gt;");
    expect(publicHtml).not.toContain("<script>");
    expect(publicHtml).toContain('href="#consultas"');
    expect(editorHtml).not.toContain('href="#consultas"');
    expect(websiteAssetIds(doc)).toEqual([imageId]);
  });
});
