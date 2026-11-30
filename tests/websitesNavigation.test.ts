import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import { websiteDocumentSchema } from "@/lib/websites/document";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import { websiteLayoutStyle } from "@/lib/websites/responsive";
import {
  copyWebsiteElement,
  createWebsitePasteCommand,
} from "@/lib/websites/clipboard";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";

function fixture() {
  const document = createWebsiteDocument("Menú");
  const menu = createWebsiteElement("container");
  if (menu.type !== "container") throw Error("Expected container");
  menu.mobileMenu = true;
  const link = createWebsiteElement("button");
  if (link.type !== "button") throw Error("Expected button");
  link.href = "/otra";
  link.text = "Otra página";
  menu.children = [link];
  document.shared = { header: [menu], footer: [] };
  document.pages.push({
    id: "pg_other",
    path: "/otra",
    title: "Otra",
    elements: [],
  });
  return { document, menu };
}

describe("mobile navigation", () => {
  it("is opt-in and rejects malformed flags, nested menus and flags on leaf elements", () => {
    expect(
      websiteDocumentSchema.parse(createWebsiteDocument("Anterior")),
    ).toBeTruthy();
    const { document, menu } = fixture();
    expect(websiteDocumentSchema.parse(document)).toEqual(document);
    Object.assign(menu, { mobileMenu: "true" });
    expect(websiteDocumentSchema.safeParse(document).success).toBe(false);
    menu.mobileMenu = true;
    Object.assign(menu.children[0], { mobileMenu: true });
    expect(websiteDocumentSchema.safeParse(document).success).toBe(false);
    const nested = createWebsiteElement("container");
    Object.assign(nested, { mobileMenu: true });
    menu.children = [nested];
    expect(websiteDocumentSchema.safeParse(document).success).toBe(false);
  });

  it("renders an initially closed disclosure and real navigation links on each shared page", () => {
    const { document } = fixture();
    for (const page of document.pages) {
      const html = renderToStaticMarkup(
        createElement(WebsiteRenderer, {
          document,
          path: page.path,
          basePath: "/w/site",
          landmarks: true,
        }),
      );
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('aria-label="Abrir menú"');
      const panelId = html.match(/aria-controls="([^"]+)"/)![1];
      expect(html).toContain(`<nav id="${panelId}"`);
      expect(html).toContain('data-open="false"');
      expect(html).toContain('href="/w/site/otra"');
      expect(html.includes('aria-current="page"')).toBe(page.path === "/otra");
      expect(html).not.toContain('role="menu"');
    }
  });

  it("keeps links expanded and selectable on the editing canvas, even in an inactive shared region", () => {
    const { document, menu } = fixture();
    for (const editableRegion of ["header", "page"] as const) {
      const html = renderToStaticMarkup(
        createElement(WebsiteRenderer, {
          document,
          editableRegion,
          onSelect: () => {},
        }),
      );
      expect(html).not.toContain('aria-label="Abrir menú"');
      expect(html).toContain(`data-website-node="${menu.children[0].id}"`);
      expect(html).not.toContain("<nav");
    }
  });

  it("gives copied menus unique disclosure destinations and preserves responsive styles through undo/redo", () => {
    const { document, menu } = fixture();
    menu.layout.mobile = { flow: "column", columns: 1, width: 100, padding: 0 };
    const clipboard = copyWebsiteElement(
      "site",
      document,
      document.pages[0].id,
      "header",
      menu.id,
    )!;
    const command = createWebsitePasteCommand({
      siteId: "site",
      document,
      clipboard,
      target: {
        pageId: document.pages[0].id,
        region: "header",
        parentId: null,
      },
    });
    const result = executeWebsiteCommand(document, command);
    expect(result.ok).toBe(true);
    expect(command.element).toMatchObject({
      mobileMenu: true,
      layout: menu.layout,
    });
    const html = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: result.document }),
    );
    const ids = Array.from(
      html.matchAll(/aria-controls="([^"]+)"/g),
      (match) => match[1],
    );
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    let history = websiteHistoryReducer(
      { past: [], present: document, future: [] },
      { type: "commit", document: result.document },
    );
    history = websiteHistoryReducer(history, { type: "undo" });
    expect(history.present).toEqual(document);
    history = websiteHistoryReducer(history, { type: "redo" });
    expect(history.present).toEqual(result.document);
  });

  it("fills a configured button width only on the device that has an explicit width", () => {
    const button = createWebsiteElement("button");
    button.layout.width = null;
    button.layout.mobile.width = 280;
    expect(websiteLayoutStyle(button.layout)).toMatchObject({
      "--action-width": "auto",
      "--mobile-action-width": "100%",
    });
    button.layout.width = 360;
    button.layout.mobile.width = null;
    expect(websiteLayoutStyle(button.layout)).toMatchObject({
      "--action-width": "100%",
      "--mobile-action-width": "auto",
    });
  });
});
