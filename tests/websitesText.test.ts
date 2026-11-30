import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  clearWebsiteTextOverrides,
  formatWebsiteText,
  websiteTextSegments,
  websiteTextSelectionStyle,
  websiteTextValue,
} from "@/lib/websites/text";
import { websiteDocumentSchema } from "@/lib/websites/document";
import { createWebsiteDocument } from "@/lib/websites/elements";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import { websiteTextStyleProperties } from "@/components/websites/WebsiteTextContent";
import type { WebsiteElement } from "@/types/websites";

const titleIn = (doc: ReturnType<typeof createWebsiteDocument>) => {
  const hero = doc.pages[0].elements[0];
  if (hero.type !== "container") throw new Error("Expected hero");
  const title = hero.children[1];
  if (title.type !== "text") throw new Error("Expected title");
  return title;
};

describe("inline website text and its layout box", () => {
  it("preserves inherited typography in both the editable DOM and public renderer", () => {
    const style = websiteTextStyleProperties({ fontWeight: 700, fontSize: 48 });
    expect(style).toEqual({
      fontWeight: 700,
      "--inline-font-size": "48px",
      "--mobile-inline-font-size": "48px",
    });
    expect(style).not.toHaveProperty("fontFamily");
  });
  it("formats a selection without changing content or neighboring text", () => {
    const original = { text: "Viajar con Mupu" };
    const bold = formatWebsiteText(
      original,
      { from: 11, to: 15 },
      { fontWeight: 700 },
    );
    expect(bold).toEqual({
      text: original.text,
      inlineStyles: [{ from: 11, to: 15, style: { fontWeight: 700 } }],
    });
    const colored = formatWebsiteText(
      bold,
      { from: 0, to: 6 },
      { color: "#036b82" },
    );
    expect(websiteTextSegments(colored)).toEqual([
      { text: "Viajar", style: { color: "#036b82" } },
      { text: " con ", style: {} },
      { text: "Mupu", style: { fontWeight: 700 } },
    ]);
    expect(original).toEqual({ text: "Viajar con Mupu" });
  });

  it("splits overlapping formats and merges adjacent equal styles", () => {
    const bold = formatWebsiteText(
      { text: "abcdef" },
      { from: 0, to: 6 },
      { fontWeight: 700 },
    );
    const italic = formatWebsiteText(
      bold,
      { from: 2, to: 4 },
      { italic: true },
    );
    expect(italic.inlineStyles).toEqual([
      { from: 0, to: 2, style: { fontWeight: 700 } },
      { from: 2, to: 4, style: { fontWeight: 700, italic: true } },
      { from: 4, to: 6, style: { fontWeight: 700 } },
    ]);
    expect(
      websiteTextValue([
        { text: "ab", style: { italic: true } },
        { text: "cd", style: { italic: true } },
      ]).inlineStyles,
    ).toHaveLength(1);
  });

  it("clears only conflicting overrides when styling the whole block", () => {
    const value = {
      text: "Mupu",
      inlineStyles: [
        { from: 0, to: 4, style: { color: "#ff0000", italic: true } },
      ],
    };
    expect(
      clearWebsiteTextOverrides(value, { color: "#000000" }).inlineStyles,
    ).toEqual([{ from: 0, to: 4, style: { italic: true } }]);
    expect(
      websiteTextSelectionStyle(value, { from: 0, to: 4 }, { color: "#000000" })
        .color,
    ).toBe("#ff0000");
    expect(
      websiteTextSelectionStyle(value, null, { color: "#000000" }).color,
    ).toBe("#000000");
  });

  it("represents a mixed selection without claiming that all its text is bold", () => {
    const value = formatWebsiteText(
      { text: "Mupu Viajes" },
      { from: 0, to: 4 },
      { fontWeight: 700 },
    );
    const base = { fontWeight: 400, italic: false };
    expect(websiteTextSelectionStyle(value, { from: 0, to: 11 }, base)).toEqual(
      { italic: false },
    );
    expect(
      websiteTextSelectionStyle(value, { from: 0, to: 4 }, base).fontWeight,
    ).toBe(700);
  });

  it("accepts saved plain documents and richer text without a database migration", () => {
    const doc = createWebsiteDocument("Agencia");
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    const title = titleIn(doc);
    Object.assign(
      title,
      formatWebsiteText(
        title,
        { from: 0, to: 2 },
        { fontWeight: 700, italic: true },
      ),
    );
    title.layout = {
      ...title.layout,
      width: 480,
      minWidth: 180,
      maxWidth: 600,
      selfAlign: "end",
      marginTop: 12,
    };
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
  });

  it("rejects out-of-bounds, overlapping and unsafe formatting payloads", () => {
    const doc = createWebsiteDocument("Agencia");
    const title = titleIn(doc);
    title.inlineStyles = [
      { from: 0, to: title.text.length + 1, style: { fontWeight: 700 } },
    ];
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    title.inlineStyles = [
      { from: 0, to: 4, style: {} },
      { from: 3, to: 6, style: {} },
    ];
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    title.inlineStyles = [
      { from: 0, to: 4, style: { color: "url(javascript:alert(1))" } },
    ];
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    title.inlineStyles = [];
    title.layout = { ...title.layout, minWidth: 900, maxWidth: 200 };
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });

  it("updates text through a command without replacing its box or container", () => {
    const doc = createWebsiteDocument("Agencia");
    const title = titleIn(doc);
    title.layout.padding = 20;
    const result = executeWebsiteCommand(doc, {
      type: "text.update",
      pageId: doc.pages[0].id,
      elementId: title.id,
      text: "Nuevo texto",
    });
    expect(result.ok).toBe(true);
    expect(titleIn(result.document)).toMatchObject({
      text: "Nuevo texto",
      layout: { padding: 20 },
    });
    expect(title.text).not.toBe("Nuevo texto");
    expect(
      executeWebsiteCommand(doc, {
        type: "text.update",
        pageId: doc.pages[0].id,
        elementId: doc.pages[0].elements[0].id,
        text: "Invalid",
      }).ok,
    ).toBe(false);
  });

  it("undoes a continuous typing group as one edit and keeps formatting separate", () => {
    let history = { past: [] as string[], present: "", future: [] as string[] };
    history = websiteHistoryReducer(history, { type: "commit", document: "M" });
    history = websiteHistoryReducer(history, {
      type: "commit",
      document: "Mupu",
      merge: true,
    });
    expect(websiteHistoryReducer(history, { type: "undo" }).present).toBe("");
    const formatted = websiteHistoryReducer(history, {
      type: "commit",
      document: "MUPU",
    });
    expect(websiteHistoryReducer(formatted, { type: "undo" }).present).toBe(
      "Mupu",
    );
    expect(
      websiteHistoryReducer(
        websiteHistoryReducer(formatted, { type: "undo" }),
        { type: "redo" },
      ).present,
    ).toBe("MUPU");
  });

  it("renders rich text safely on the public site without editor controls", () => {
    const doc = createWebsiteDocument("Agencia");
    const title = titleIn(doc);
    Object.assign(title, {
      text: "Mupu <script>alert(1)</script>",
      inlineStyles: [{ from: 0, to: 4, style: { fontWeight: 700 } }],
    });
    const html = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: doc }),
    );
    expect(html).toContain('style="font-weight:700">Mupu</span>');
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("contenteditable");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('role="toolbar"');
    expect(doc.pages[0].elements[0].type).toBe(
      "container" as WebsiteElement["type"],
    );
  });
});
