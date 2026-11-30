import { describe, expect, it } from "vitest";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import {
  createWebsiteSection,
  WEBSITE_SECTIONS,
} from "@/lib/websites/sections";
import {
  visitWebsiteElements,
  websiteDocumentSchema,
  websitePublicationIssues,
} from "@/lib/websites/document";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";

describe("multi-page composition", () => {
  it("composes three rich pages within limits with unique editable elements and valid navigation", () => {
    const doc = createWebsiteDocument("Agencia de prueba");
    doc.pages = [
      { id: "pg_home", title: "Inicio", path: "/", elements: [] },
      { id: "pg_trips", title: "Viajes", path: "/viajes", elements: [] },
      { id: "pg_team", title: "Nosotros", path: "/nosotros", elements: [] },
    ];
    for (const page of doc.pages) {
      page.elements = WEBSITE_SECTIONS.map(({ key }) =>
        createWebsiteSection(key, doc),
      );
    }
    const ids = new Set<string>();
    visitWebsiteElements(doc, (node) => {
      expect(ids.has(node.id)).toBe(false);
      ids.add(node.id);
      if (node.type === "image") {
        node.assetId = "00000000-0000-4000-a000-000000000001";
        node.alt = "Paisaje de demostración";
      }
    });
    expect(ids.size).toBeGreaterThanOrEqual(100);
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    expect(websitePublicationIssues(doc)).toEqual([]);
  });

  it("renames a page atomically, rewrites exact internal destinations and supports undo", () => {
    const doc = createWebsiteDocument("Agencia");
    doc.pages.push({
      id: "pg_team",
      title: "Equipo",
      path: "/equipo",
      elements: [],
    });
    const hrefs = [
      "/equipo",
      "/equipo#historia",
      "/equipo?origen=inicio#historia",
      "/equipo/otra",
      "https://example.com/equipo",
    ];
    doc.pages[0].elements = hrefs.map((href) => ({
      ...createWebsiteElement("button"),
      type: "button",
      text: "Visitar",
      href,
    }));
    const result = executeWebsiteCommand(doc, {
      type: "page.update",
      pageId: "pg_team",
      title: "Nosotros",
      path: "/nosotros",
    });
    expect(result.ok).toBe(true);
    expect(
      result.document.pages[0].elements.map(
        (node) => node.type === "button" && node.href,
      ),
    ).toEqual([
      "/nosotros",
      "/nosotros#historia",
      "/nosotros?origen=inicio#historia",
      "/equipo/otra",
      "https://example.com/equipo",
    ]);
    expect(doc.pages[1].path).toBe("/equipo");
    const history = websiteHistoryReducer(
      { past: [], present: doc, future: [] },
      { type: "commit", document: result.document },
    );
    expect(websiteHistoryReducer(history, { type: "undo" }).present).toEqual(
      doc,
    );
  });

  it("rejects collisions, reserved paths and moving the homepage without mutating links", () => {
    const doc = createWebsiteDocument("Agencia");
    doc.pages.push({
      id: "pg_team",
      title: "Equipo",
      path: "/equipo",
      elements: [],
    });
    for (const [id, path] of [
      ["pg_team", "/"],
      ["pg_team", "/api/conflict"],
      [doc.pages[0].id, "/inicio"],
    ]) {
      const result = executeWebsiteCommand(doc, {
        type: "page.update",
        pageId: id,
        title: "Cambio",
        path,
      });
      expect(result.ok).toBe(false);
      expect(result.document).toBe(doc);
    }
  });

  it("validates image proportions and preserves compatibility with previous documents", () => {
    const doc = createWebsiteDocument("Agencia");
    const image = createWebsiteElement("image");
    if (image.type !== "image") throw Error("image expected");
    doc.pages[0].elements.push(image);
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    image.fit = "contain";
    image.aspectRatio = "16:9";
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    // @ts-expect-error Hostile documents must reject unsupported proportions.
    image.aspectRatio = 0;
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
});
