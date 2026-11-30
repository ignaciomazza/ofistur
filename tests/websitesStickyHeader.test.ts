import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import { websiteDocumentSchema } from "@/lib/websites/document";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";

function fixture() {
  const doc = createWebsiteDocument("Cabecera");
  doc.shared = {
    header: [createWebsiteElement("image")],
    footer: [createWebsiteElement("text")],
  };
  doc.pages.push({
    id: "pg_other",
    path: "/otra",
    title: "Otra",
    elements: [createWebsiteElement("text")],
  });
  return doc;
}

describe("shared sticky header", () => {
  it("is optional in existing revisions and rejects non-boolean values", () => {
    const doc = fixture();
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    for (const value of [true, false]) {
      doc.stickyHeader = value;
      expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    }
    for (const value of ["true", 1, null, {}]) {
      Object.assign(doc, { stickyHeader: value });
      expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    }
  });

  it("preserves the preference during other settings and page edits, with undo and redo", () => {
    const doc = fixture();
    const result = executeWebsiteCommand(doc, {
      type: "document.settings",
      name: doc.name,
      theme: doc.theme,
      stickyHeader: true,
    });
    expect(result.ok).toBe(true);
    expect(doc).not.toHaveProperty("stickyHeader");
    let history = websiteHistoryReducer(
      { past: [], present: doc, future: [] },
      { type: "commit", document: result.document },
    );
    history = websiteHistoryReducer(history, { type: "undo" });
    expect(history.present).toEqual(doc);
    history = websiteHistoryReducer(history, { type: "redo" });
    expect(history.present.stickyHeader).toBe(true);
    const renamed = executeWebsiteCommand(history.present, {
      type: "document.settings",
      name: "Otra marca",
      theme: { ...doc.theme, accent: "#a52e2a" },
    });
    expect(renamed.ok).toBe(true);
    expect(renamed.document.stickyHeader).toBe(true);
    const pageEdit = executeWebsiteCommand(renamed.document, {
      type: "page.update",
      pageId: doc.pages[1].id,
      title: "Renombrada",
      path: "/renombrada",
    });
    expect(pageEdit.ok).toBe(true);
    expect(pageEdit.document.stickyHeader).toBe(true);
    expect(pageEdit.document.shared).toEqual(doc.shared);
    const disabled = executeWebsiteCommand(pageEdit.document, {
      type: "document.settings",
      name: doc.name,
      theme: doc.theme,
      stickyHeader: false,
    });
    expect(disabled.ok).toBe(true);
    expect(disabled.document.stickyHeader).toBe(false);
    expect(disabled.document.shared).toEqual(doc.shared);
  });

  it("keeps one semantic header and the same content on all public pages", () => {
    const doc = fixture();
    doc.stickyHeader = true;
    for (const page of doc.pages) {
      const html = renderToStaticMarkup(
        createElement(WebsiteRenderer, {
          document: doc,
          path: page.path,
          landmarks: true,
        }),
      );
      expect(html.match(/data-website-sticky-header=/g)).toHaveLength(1);
      expect(html).toContain('data-website-sticky="true"');
      expect(html.match(/<header\b/g)).toHaveLength(1);
      expect(html.match(/<main\b/g)).toHaveLength(1);
      expect(html.match(/<footer\b/g)).toHaveLength(1);
      expect(html).toContain(`data-website-node="${doc.shared!.header[0].id}"`);
      expect(html).toContain('href="#_website-content"');
    }
  });

  it("leaves editing and old or empty headers in normal flow", () => {
    const doc = fixture();
    const markup = (editing = false) =>
      renderToStaticMarkup(
        createElement(WebsiteRenderer, {
          document: doc,
          ...(editing ? { onSelect: () => {} } : {}),
        }),
      );
    expect(markup()).not.toContain("data-website-sticky-header=");
    doc.stickyHeader = true;
    expect(markup(true)).not.toContain("data-website-sticky-header=");
    doc.shared!.header = [];
    expect(markup()).not.toContain("data-website-sticky-header=");
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
  });
});
