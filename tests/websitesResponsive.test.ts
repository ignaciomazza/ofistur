import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import { websiteDocumentSchema } from "@/lib/websites/document";
import {
  websiteLayoutForDevice,
  updateWebsiteLayout,
} from "@/lib/websites/responsive";
import {
  createWebsiteBackground,
  websiteBackgroundForDevice,
  updateWebsiteBackground,
} from "@/lib/websites/background";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import type { WebsiteLayoutValues } from "@/types/websites";

function fixture() {
  const doc = createWebsiteDocument("Responsive");
  const node = createWebsiteElement("container");
  if (node.type !== "container") throw Error("container expected");
  node.layout = {
    flow: "grid",
    columns: 2,
    gap: 24,
    padding: 64,
    width: 960,
    minWidth: 200,
    maxWidth: 1200,
    height: 300,
    minHeight: 100,
    maxHeight: 600,
    align: "start",
    selfAlign: "center",
    marginTop: 14,
    marginBottom: 22,
    mobile: { flow: "column", columns: 1 },
  };
  node.children = [createWebsiteElement("text")];
  node.backgroundImage = createWebsiteBackground(
    "00000000-0000-4000-a000-000000000001",
  );
  doc.pages[0].elements = [node];
  return { doc, node };
}

describe("independent desktop and mobile layout", () => {
  it("keeps old documents unchanged, including their original mobile padding and distribution", () => {
    const { doc, node } = fixture();
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    expect(websiteLayoutForDevice(node.layout, "desktop")).toMatchObject({
      width: 960,
      padding: 64,
      flow: "grid",
    });
    expect(websiteLayoutForDevice(node.layout, "mobile")).toMatchObject({
      width: 960,
      padding: 24,
      gap: 24,
      flow: "column",
    });
    node.layout.padding = 8;
    expect(websiteLayoutForDevice(node.layout, "mobile").padding).toBe(8);
    expect(node.layout.mobile).toEqual({ flow: "column", columns: 1 });
  });
  it.each(["desktop", "mobile"] as const)(
    "changes every layout control on %s without changing the other device, even on the first edit",
    (device) => {
      const { node } = fixture();
      const other = device === "desktop" ? "mobile" : "desktop";
      const before = structuredClone(node.layout);
      const otherBefore = websiteLayoutForDevice(before, other);
      const patch: Required<WebsiteLayoutValues> = {
        width: null,
        minWidth: null,
        maxWidth: 700,
        height: null,
        minHeight: 80,
        maxHeight: null,
        padding: 40,
        gap: 0,
        marginTop: 0,
        marginBottom: 34,
        selfAlign: "end",
        align: "center",
        flow: "row",
        columns: 3,
      };
      const result = updateWebsiteLayout(node.layout, device, patch);
      expect(websiteLayoutForDevice(result, device)).toEqual(patch);
      expect(websiteLayoutForDevice(result, other)).toEqual(otherBefore);
      expect(node.layout).toEqual(before);
    },
  );
  it("keeps both sets stable through repeated edits and explicit auto/zero values", () => {
    const { node } = fixture();
    let layout = updateWebsiteLayout(node.layout, "mobile", {
      width: null,
      height: null,
      maxWidth: null,
      minWidth: 0,
      padding: 0,
      gap: 0,
      marginTop: 0,
    });
    const mobile = websiteLayoutForDevice(layout, "mobile");
    layout = updateWebsiteLayout(layout, "desktop", {
      width: 1100,
      height: 480,
      padding: 100,
      gap: 50,
      marginTop: 50,
    });
    expect(websiteLayoutForDevice(layout, "mobile")).toEqual(mobile);
    layout = updateWebsiteLayout(layout, "mobile", { padding: 36 });
    expect(websiteLayoutForDevice(layout, "desktop")).toMatchObject({
      width: 1100,
      height: 480,
      padding: 100,
      gap: 50,
      marginTop: 50,
    });
    expect(websiteLayoutForDevice(layout, "mobile")).toMatchObject({
      width: null,
      height: null,
      maxWidth: null,
      minWidth: 0,
      padding: 36,
      gap: 0,
    });
  });
  it.each([
    { width: -1 },
    { height: Infinity },
    { padding: 161 },
    { gap: 121 },
    { marginTop: 241 },
    { columns: 4 },
    { align: "unsafe" },
    { maxWidth: 0 },
    { arbitrary: "value" },
  ])("rejects invalid mobile layout values %j", (patch) => {
    const { doc, node } = fixture();
    Object.assign(node.layout.mobile, patch);
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it("checks minimum/maximum relationships in the resolved mobile layout and allows explicit automatic limits", () => {
    const { doc, node } = fixture();
    node.layout.mobile.minWidth = 1500;
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    node.layout.mobile.maxWidth = null;
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    node.layout.mobile.minHeight = 700;
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    node.layout.mobile.maxHeight = null;
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    node.layout.minWidth = 1600;
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it.each(["desktop", "mobile"] as const)(
    "keeps the other background position/fit unchanged when editing %s first",
    (device) => {
      const { node } = fixture();
      const image = node.backgroundImage!;
      const original = structuredClone(image);
      const other = device === "desktop" ? "mobile" : "desktop";
      const before = websiteBackgroundForDevice(image, other);
      const updated = updateWebsiteBackground(image, device, {
        position: { x: 0, y: 100 },
        fit: "contain",
      });
      expect(websiteBackgroundForDevice(updated, device)).toEqual({
        position: { x: 0, y: 100 },
        fit: "contain",
      });
      expect(websiteBackgroundForDevice(updated, other)).toEqual(before);
      expect(updated.overlay).toEqual(original.overlay);
      expect(updated.assetId).toBe(original.assetId);
      expect(image).toEqual(original);
    },
  );
  it.each([
    { fit: "repeat", position: { x: 0, y: 0 } },
    { fit: "cover", position: { x: 101, y: 0 } },
    { fit: "cover", position: { x: 50, y: -1 } },
    { fit: "cover", position: { x: 0, y: 0 }, assetId: "untrusted" },
  ])("rejects invalid mobile background values %j", (mobile) => {
    const { doc, node } = fixture();
    Object.assign(node.backgroundImage!, { mobile });
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it("renders both device layouts and background positions in shared content on every public page", () => {
    const { doc, node } = fixture();
    node.layout = updateWebsiteLayout(node.layout, "mobile", {
      width: 340,
      height: null,
      padding: 36,
      marginBottom: 0,
    });
    node.backgroundImage = updateWebsiteBackground(
      node.backgroundImage!,
      "mobile",
      { position: { x: 80, y: 20 } },
    );
    doc.shared = { header: [node], footer: [] };
    doc.pages[0].elements = [createWebsiteElement("text")];
    doc.pages.push({
      id: "pg_other",
      title: "Otra",
      path: "/otra",
      elements: [],
    });
    for (const page of doc.pages) {
      const html = renderToStaticMarkup(
        createElement(WebsiteRenderer, {
          document: doc,
          path: page.path,
          mediaBasePath: "/public/media",
        }),
      );
      expect(html).toContain("--width:960px");
      expect(html).toContain("--mobile-width:340px");
      expect(html).toContain("--height:300px");
      expect(html).toContain("--mobile-height:auto");
      expect(html).toContain("--mobile-padding:36px");
      expect(html).toContain("--background-position:center, 50% 50%");
      expect(html).toContain("--mobile-background-position:center, 80% 20%");
      expect(html).toContain(`/public/media/${node.backgroundImage.assetId}`);
      expect(html.match(/data-website-node=/g)).toHaveLength(
        page.elements.length + 2,
      );
    }
  });
  it("preserves both device variants through shared updates, duplication, validation and undo/redo", () => {
    const { doc, node } = fixture();
    doc.shared = { header: [node], footer: [] };
    doc.pages[0].elements = [];
    const changed = {
      ...node,
      layout: updateWebsiteLayout(node.layout, "mobile", {
        padding: 38,
        height: null,
      }),
    };
    const result = executeWebsiteCommand(doc, {
      type: "element.update",
      pageId: doc.pages[0].id,
      region: "header",
      element: changed,
    });
    expect(result.ok).toBe(true);
    expect(websiteDocumentSchema.parse(result.document)).toEqual(
      result.document,
    );
    const copied = executeWebsiteCommand(result.document, {
      type: "element.duplicate",
      pageId: doc.pages[0].id,
      region: "header",
      elementId: node.id,
      newIds: {
        [node.id]: "el_copied",
        [node.children[0].id]: "el_child_copy",
      },
    });
    expect(copied.ok).toBe(true);
    expect(copied.document.shared!.header[1].layout).toEqual(changed.layout);
    let history = websiteHistoryReducer(
      { past: [], present: doc, future: [] },
      { type: "commit", document: result.document },
    );
    history = websiteHistoryReducer(history, { type: "undo" });
    expect(history.present).toEqual(doc);
    history = websiteHistoryReducer(history, { type: "redo" });
    expect(history.present).toEqual(result.document);
  });
});
