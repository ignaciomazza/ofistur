import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import {
  isSafeWebsiteHref,
  websiteDocumentSchema,
  websitePublicationIssues,
} from "@/lib/websites/document";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import { updateWebsiteLayout } from "@/lib/websites/responsive";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import {
  copyWebsiteElement,
  createWebsitePasteCommand,
} from "@/lib/websites/clipboard";

describe("website contact actions and presentation", () => {
  it("keeps optional tablet stacking outside mobile overrides during edits and copying", () => {
    const doc = createWebsiteDocument("Adaptable");
    const root = doc.pages[0].elements[0];
    root.layout.stackOnTablet = true;
    root.layout = updateWebsiteLayout(root.layout, "desktop", { padding: 40 });
    expect(root.layout.stackOnTablet).toBe(true);
    expect(root.layout.mobile).not.toHaveProperty("stackOnTablet");
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    const clipboard = copyWebsiteElement(
      "site",
      doc,
      doc.pages[0].id,
      "page",
      root.id,
    )!;
    const command = createWebsitePasteCommand({
      siteId: "site",
      document: doc,
      clipboard,
      target: { pageId: doc.pages[0].id, region: "page", parentId: null },
    });
    expect(command.element.layout.stackOnTablet).toBe(true);
    expect(executeWebsiteCommand(doc, command).ok).toBe(true);
    const html = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: doc }),
    );
    expect(html).toContain('data-website-stack-tablet="true"');
    Object.assign(root.layout, { stackOnTablet: "true" });
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it.each([
    "mailto:info@mupuviajes.com.ar",
    "mailto:travel+office@example.co.uk",
    "tel:+5491134224808",
    "tel:1134224808",
  ])("allows a direct contact destination %s", (href) => {
    const doc = createWebsiteDocument("Contacto");
    const action = createWebsiteElement("button");
    if (action.type !== "button") throw Error("button expected");
    action.href = href;
    doc.pages[0].elements.push(action);
    expect(isSafeWebsiteHref(href)).toBe(true);
    expect(websitePublicationIssues(doc)).toEqual([]);
    const html = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: doc, basePath: "/w/site" }),
    );
    expect(html).toContain(`href="${href}"`);
    expect(html).not.toContain(`/w/site${href}`);
  });
  it.each([
    "mailto:info@example.com?bcc=other@example.com",
    "mailto:info%0d%0abcc@example.com",
    "mailto:info@example.com\nBcc:test",
    "mailto:info@example.com,other@example.com",
    "tel:+54911;phone-context=example.com",
    "tel:+54911?call=1",
    "tel:javascript:alert(1)",
    "mailto:javascript:alert(1)",
    "tel:+54 91134224808",
  ])("rejects malformed or injected contact destination %s", (href) => {
    expect(isSafeWebsiteHref(href)).toBe(false);
  });
  it.each(["solid", "outline", "text"] as const)(
    "keeps %s action style through copy and editing",
    (variant) => {
      const doc = createWebsiteDocument("Estilos");
      const action = createWebsiteElement("button");
      if (action.type !== "button") throw Error("button expected");
      action.href = "/";
      action.variant = variant;
      action.appearance.border = { width: 1, color: "#ddd9cf" };
      doc.pages[0].elements.push(action);
      const clipboard = copyWebsiteElement(
        "site",
        doc,
        doc.pages[0].id,
        "page",
        action.id,
      )!;
      const command = createWebsitePasteCommand({
        siteId: "site",
        document: doc,
        clipboard,
        target: { pageId: doc.pages[0].id, region: "page", parentId: null },
      });
      const result = executeWebsiteCommand(doc, command);
      expect(result.ok).toBe(true);
      expect(command.element).toMatchObject({
        variant,
        appearance: { border: { width: 1, color: "#ddd9cf" } },
      });
      expect(websitePublicationIssues(result.document)).toEqual([]);
    },
  );
  it("preserves legacy rendering and accepts only bounded borders and known variants", () => {
    const doc = createWebsiteDocument("Anterior");
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    const root = doc.pages[0].elements[0];
    root.appearance.border = { width: 7, color: "#000000" };
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    root.appearance.border = { width: 1, color: "url(https://example.com)" };
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    const action = createWebsiteElement("button");
    Object.assign(action, { variant: "raw-html" });
    doc.pages[0].elements = [action];
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it("provides one main, header, footer and skip destination only when public landmarks are enabled", () => {
    const doc = createWebsiteDocument("Accesible");
    doc.shared = {
      header: [createWebsiteElement("text")],
      footer: [createWebsiteElement("text")],
    };
    const html = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: doc, landmarks: true }),
    );
    expect(html.match(/<main\b/g)).toHaveLength(1);
    expect(html).toContain("<header");
    expect(html).toContain("<footer");
    expect(html).toContain('href="#_website-content"');
    expect(html).toContain('id="_website-content"');
    const preview = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: doc }),
    );
    expect(preview).not.toContain("<main");
    expect(preview).not.toContain("Saltar al contenido");
  });
});
