import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import { websiteDocumentSchema } from "@/lib/websites/document";
import { websiteTextSegments, websiteTextValue } from "@/lib/websites/text";
import {
  applyWebsiteTextStyle,
  updateWebsiteTypography,
  websiteInlineStyleForDevice,
  websiteTextSelectionForDevice,
  websiteTypographyForDevice,
} from "@/lib/websites/text-responsive";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import { websiteTextStyleProperties } from "@/components/websites/WebsiteTextContent";
import type { WebsiteDevice, WebsiteElement } from "@/types/websites";
type TextElement = Extract<WebsiteElement, { type: "text" | "button" }>;
function fixture(type: "text" | "button" = "text") {
  const doc = createWebsiteDocument("Tipografía");
  const element = createWebsiteElement(type);
  if (element.type !== "text" && element.type !== "button")
    throw Error("text expected");
  element.text = "Mupu Viajes";
  element.appearance = {
    ...element.appearance,
    fontSize: 40,
    lineHeight: 1.2,
    textAlign: "left",
  };
  element.inlineStyles = [
    {
      from: 0,
      to: 4,
      style: {
        fontSize: 52,
        lineHeight: 1.4,
        fontWeight: 700,
        color: "#036b82",
      },
    },
  ];
  doc.pages[0].elements = [element];
  return { doc, element };
}
function runs(element: TextElement, device: WebsiteDevice) {
  const base = {
    color: element.appearance.color,
    fontWeight: element.appearance.fontWeight ?? 400,
    ...websiteTypographyForDevice(element.appearance, device),
  };
  return websiteTextSegments(element).flatMap((segment) =>
    Array.from(segment.text).map((char) => ({
      char,
      ...base,
      ...websiteInlineStyleForDevice(segment.style, device),
    })),
  );
}
describe("responsive inline website text", () => {
  it("keeps old plain/rich text and automatic headings unchanged", () => {
    const { doc, element } = fixture();
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    expect(runs(element, "desktop")).toEqual(runs(element, "mobile"));
    element.appearance.fontSize = null;
    element.appearance.lineHeight = null;
    const edited = applyWebsiteTextStyle(
      element,
      null,
      { fontSize: 64 },
      "desktop",
    );
    expect(websiteTypographyForDevice(edited.appearance, "mobile")).toEqual({
      fontSize: null,
      lineHeight: null,
      textAlign: "left",
    });
  });
  it.each(["desktop", "mobile"] as const)(
    "changes the whole text size and line height on %s while preserving the other view's word formatting",
    (device) => {
      const { element } = fixture();
      const original = structuredClone(element);
      const other = device === "desktop" ? "mobile" : "desktop";
      const before = runs(element, other);
      const result = applyWebsiteTextStyle(
        element,
        null,
        { fontSize: 28, lineHeight: 1.7 },
        device,
      );
      expect(
        runs(result, device).every(
          (run) => run.fontSize === 28 && run.lineHeight === 1.7,
        ),
      ).toBe(true);
      expect(runs(result, other)).toEqual(before);
      expect(element).toEqual(original);
      expect(result.text).toBe(element.text);
      expect(result.layout).toEqual(element.layout);
      expect(result.inlineStyles![0].style).toMatchObject({
        fontWeight: 700,
        color: "#036b82",
      });
    },
  );
  it.each(["desktop", "mobile"] as const)(
    "formats selected words on %s without changing neighboring characters or the other view",
    (device) => {
      const { element } = fixture();
      const other = device === "desktop" ? "mobile" : "desktop";
      const before = runs(element, other);
      const current = runs(element, device);
      const result = applyWebsiteTextStyle(
        element,
        { from: 2, to: 7 },
        { fontSize: 24, lineHeight: 1.8 },
        device,
      );
      const after = runs(result, device);
      expect(after.slice(0, 2)).toEqual(current.slice(0, 2));
      expect(after.slice(7)).toEqual(current.slice(7));
      expect(
        after
          .slice(2, 7)
          .every((run) => run.fontSize === 24 && run.lineHeight === 1.8),
      ).toBe(true);
      expect(runs(result, other)).toEqual(before);
    },
  );
  it("preserves alternating word/block changes on both devices, including clearing one metric only", () => {
    let { element } = fixture();
    element = applyWebsiteTextStyle(
      element,
      { from: 5, to: 11 },
      { fontSize: 20 },
      "mobile",
    );
    const mobile = runs(element, "mobile");
    element = applyWebsiteTextStyle(element, null, { fontSize: 60 }, "desktop");
    expect(runs(element, "mobile")).toEqual(mobile);
    const desktop = runs(element, "desktop");
    element = applyWebsiteTextStyle(element, null, { lineHeight: 2 }, "mobile");
    expect(runs(element, "desktop")).toEqual(desktop);
    expect(runs(element, "mobile").map((run) => run.fontSize)).toEqual(
      mobile.map((run) => run.fontSize),
    );
    expect(runs(element, "mobile").every((run) => run.lineHeight === 2)).toBe(
      true,
    );
  });
  it("keeps alignment independent and preserves automatic metrics when first editing alignment", () => {
    const { element } = fixture();
    element.appearance.fontSize = null;
    let appearance = updateWebsiteTypography(element.appearance, "desktop", {
      textAlign: "center",
    });
    expect(websiteTypographyForDevice(appearance, "mobile")).toEqual({
      fontSize: null,
      lineHeight: 1.2,
      textAlign: "left",
    });
    appearance = updateWebsiteTypography(appearance, "mobile", {
      textAlign: "right",
    });
    expect(appearance.textAlign).toBe("center");
    expect(appearance.mobile!.textAlign).toBe("right");
  });
  it("reports active-device and mixed selection metrics without discarding shared styles", () => {
    let { element } = fixture();
    element = applyWebsiteTextStyle(
      element,
      { from: 0, to: 4 },
      { fontSize: 22 },
      "mobile",
    );
    const base = { fontSize: 40, lineHeight: 1.2, fontWeight: 400 };
    expect(
      websiteTextSelectionForDevice(
        element,
        { from: 0, to: 4 },
        base,
        "mobile",
      ),
    ).toMatchObject({ fontSize: 22, lineHeight: 1.4, fontWeight: 700 });
    expect(
      websiteTextSelectionForDevice(
        element,
        { from: 0, to: 4 },
        base,
        "desktop",
      ).fontSize,
    ).toBe(52);
    expect(
      websiteTextSelectionForDevice(
        element,
        { from: 0, to: 11 },
        base,
        "mobile",
      ).fontSize,
    ).toBeUndefined();
    expect(
      websiteTextSelectionForDevice(element, null, base, "mobile").fontSize,
    ).toBe(40);
  });
  it("keeps a shared color/bold edit from clearing mobile metrics and merges equivalent adjacent spans", () => {
    let { element } = fixture();
    element = applyWebsiteTextStyle(
      element,
      { from: 0, to: 4 },
      { fontSize: 22, lineHeight: 1.6 },
      "mobile",
    );
    const old = runs(element, "mobile").map(({ fontSize, lineHeight }) => ({
      fontSize,
      lineHeight,
    }));
    element = applyWebsiteTextStyle(
      element,
      null,
      { color: "#ff0000", fontWeight: 400 },
      "desktop",
    );
    expect(
      runs(element, "mobile").map(({ fontSize, lineHeight }) => ({
        fontSize,
        lineHeight,
      })),
    ).toEqual(old);
    expect(
      runs(element, "desktop").every(
        (run) => run.color === "#ff0000" && run.fontWeight === 400,
      ),
    ).toBe(true);
    const style = { mobile: { fontSize: 22, lineHeight: null } };
    expect(
      websiteTextValue([
        { text: "Mu", style },
        { text: "pu", style },
      ]).inlineStyles,
    ).toHaveLength(1);
  });
  it.each([
    { fontSize: 9, lineHeight: 1.2, textAlign: "left" },
    { fontSize: 121, lineHeight: 1.2, textAlign: "left" },
    { fontSize: Infinity, lineHeight: 1.2, textAlign: "left" },
    { fontSize: 24, lineHeight: 0.7, textAlign: "left" },
    { fontSize: 24, lineHeight: 3.1, textAlign: "left" },
    { fontSize: 24, lineHeight: 1.2, textAlign: "unsafe" },
    { fontSize: 24, lineHeight: 1.2, textAlign: "left", color: "#ffffff" },
  ])("rejects invalid or unsupported mobile typography %j", (mobile) => {
    const { doc, element } = fixture();
    Object.assign(element.appearance, { mobile });
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it("validates inline mobile values and keeps null inheritance distinct from desktop overrides", () => {
    const { doc, element } = fixture();
    const span = element.inlineStyles![0];
    span.style.mobile = { fontSize: null, lineHeight: null };
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    expect(websiteInlineStyleForDevice(span.style, "mobile")).toEqual({
      fontWeight: 700,
      color: "#036b82",
    });
    expect(websiteTextStyleProperties(span.style)).toMatchObject({
      "--inline-font-size": "52px",
      "--mobile-inline-font-size": "initial",
      "--inline-line-height": 1.4,
      "--mobile-inline-line-height": "initial",
    });
    span.style.mobile.fontSize = 999;
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    Object.assign(span.style.mobile, { fontSize: 20, textAlign: "right" });
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it.each(["text", "button"] as const)(
    "preserves both variants of %s through commands, undo/redo, shared regions and public rendering",
    (type) => {
      const { doc, element } = fixture(type);
      let edited = applyWebsiteTextStyle(
        element,
        null,
        { fontSize: 30, lineHeight: 1.6 },
        "mobile",
      );
      edited = {
        ...edited,
        appearance: updateWebsiteTypography(edited.appearance, "mobile", {
          textAlign: "center",
        }),
      };
      doc.shared = { header: [element], footer: [] };
      doc.pages[0].elements = [];
      const result = executeWebsiteCommand(doc, {
        type: "element.update",
        region: "header",
        pageId: doc.pages[0].id,
        element: edited,
      });
      expect(result.ok).toBe(true);
      expect(websiteDocumentSchema.parse(result.document)).toEqual(
        result.document,
      );
      const html = renderToStaticMarkup(
        createElement(WebsiteRenderer, { document: result.document }),
      );
      expect(html).toContain("--desktop-font-size:40px");
      expect(html).toContain("--mobile-font-size:30px");
      expect(html).toContain("--mobile-line-height:1.6");
      expect(html).toContain("--mobile-text-align:center");
      expect(html).not.toContain("contenteditable");
      expect(html).not.toContain('role="toolbar"');
      let history = websiteHistoryReducer(
        { past: [], present: doc, future: [] },
        { type: "commit", document: result.document },
      );
      history = websiteHistoryReducer(history, { type: "undo" });
      expect(history.present).toEqual(doc);
      history = websiteHistoryReducer(history, { type: "redo" });
      expect(history.present).toEqual(result.document);
    },
  );
});
