import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import {
  createWebsiteBackground,
  websiteBackgroundStyle,
} from "@/lib/websites/background";
import {
  websiteAssetIds,
  websiteDocumentSchema,
} from "@/lib/websites/document";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
const assetId = "00000000-0000-4000-a000-000000000001";
const otherId = "00000000-0000-4000-a000-000000000002";
function fixture() {
  const doc = createWebsiteDocument("Fondos");
  const container = createWebsiteElement("container");
  if (container.type !== "container") throw Error("container expected");
  container.children = [
    createWebsiteElement("text"),
    createWebsiteElement("button"),
  ];
  const button = container.children[1];
  if (button.type === "button") button.href = "/";
  container.backgroundImage = createWebsiteBackground(assetId);
  doc.pages[0].elements = [container];
  return { doc, container };
}
describe("container image backgrounds", () => {
  it("accepts previous documents unchanged and optional removal", () => {
    const doc = createWebsiteDocument("Anterior");
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    const { doc: current, container } = fixture();
    expect(websiteDocumentSchema.parse(current)).toEqual(current);
    container.backgroundImage = null;
    expect(websiteDocumentSchema.parse(current)).toEqual(current);
    expect(websiteBackgroundStyle(null, "/media")).toEqual({});
  });
  it.each([
    { assetId: "https://example.com/image.jpg" },
    { position: { x: -1, y: 50 } },
    { position: { x: 50, y: 101 } },
    { position: { x: Infinity, y: 0 } },
    { fit: "repeat" },
    { overlay: { color: "red; background:url(x)", opacity: 50 } },
    { overlay: { color: "#000000", opacity: -1 } },
    { overlay: { color: "#000000", opacity: 101 } },
    { url: "https://example.com/arbitrary.jpg" },
  ])("rejects unsafe or out-of-range background settings: %j", (patch) => {
    const { doc, container } = fixture();
    Object.assign(container.backgroundImage!, patch);
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
  it("only allows backgrounds on containers and collects nested/shared assets once", () => {
    const { doc, container } = fixture();
    Object.assign(container.children[0], {
      backgroundImage: createWebsiteBackground(otherId),
    });
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    container.children = [];
    const nested = {
      ...container,
      id: "el_nested",
      backgroundImage: createWebsiteBackground(otherId),
      children: [],
    };
    container.children = [nested];
    doc.shared = {
      header: [{ ...container, id: "el_shared", children: [] }],
      footer: [],
    };
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    expect(websiteAssetIds(doc)).toEqual([assetId, otherId]);
  });
  it("layers the tint over a cover image without applying opacity or extra elements to the content", () => {
    const { doc, container } = fixture();
    container.backgroundImage!.position = { x: 25, y: 75 };
    container.appearance.radius = 24;
    const html = renderToStaticMarkup(
      createElement(WebsiteRenderer, {
        document: doc,
        mediaBasePath: "/api/public/websites/site/media",
      }),
    );
    expect(html).toContain(
      "linear-gradient(rgba(0, 0, 0, 0.4), rgba(0, 0, 0, 0.4))",
    );
    expect(html).toContain(`/api/public/websites/site/media/${assetId}`);
    expect(html).toContain("--background-position:center, 25% 75%");
    expect(html).toContain("--background-size:auto, cover");
    expect(html).toContain("--radius:24px");
    expect(html).toContain('href="/"');
    expect(html).not.toMatch(/(?:style="|;)opacity:/);
    expect(html).not.toContain("<img");
    expect(html.match(/data-website-node=/g)).toHaveLength(3);
  });
  it("supports a transparent/opaque tint, full image fit, and alpha colors", () => {
    const image = createWebsiteBackground(assetId);
    image.fit = "contain";
    image.overlay = { color: "#12345680", opacity: 50 };
    expect(websiteBackgroundStyle(image, "/media")).toMatchObject({
      "--background-size": "auto, contain",
      backgroundImage: expect.stringContaining(
        `rgba(18, 52, 86, ${(128 / 255) * 0.5})`,
      ),
    });
    image.overlay = { color: "#ffffff", opacity: 0 };
    expect(websiteBackgroundStyle(image, "/media").backgroundImage).toContain(
      "rgba(255, 255, 255, 0)",
    );
    image.overlay.opacity = 100;
    expect(websiteBackgroundStyle(image, "/media").backgroundImage).toContain(
      "rgba(255, 255, 255, 1)",
    );
  });
  it("updates shared backgrounds atomically, preserves children and supports remove/undo/redo", () => {
    const { doc, container } = fixture();
    doc.shared = { header: [container], footer: [] };
    doc.pages[0].elements = [createWebsiteElement("text")];
    const result = executeWebsiteCommand(doc, {
      type: "element.update",
      pageId: doc.pages[0].id,
      region: "header",
      element: { ...container, backgroundImage: null },
    });
    expect(result.ok).toBe(true);
    expect(result.document.shared!.header[0]).toMatchObject({
      children: container.children,
      backgroundImage: null,
    });
    expect(container.backgroundImage?.assetId).toBe(assetId);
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
