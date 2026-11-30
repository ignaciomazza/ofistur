import { describe, expect, it } from "vitest";
import {
  copyWebsiteElement,
  createWebsitePasteCommand,
  websitePasteTarget,
} from "@/lib/websites/clipboard";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import {
  websiteAssetIds,
  websiteDocumentSchema,
  websitePublicationIssues,
} from "@/lib/websites/document";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";
import type { WebsiteDocument, WebsiteElement } from "@/types/websites";

function fixture() {
  const doc = createWebsiteDocument("Copias");
  const root = createWebsiteElement("container", "el_source");
  if (root.type !== "container") throw Error("container expected");
  root.anchor = "consulta";
  root.visibility = { desktop: true, mobile: false };
  root.layout = {
    ...root.layout,
    width: 960,
    padding: 56,
    mobile: {
      ...root.layout.mobile,
      width: 340,
      padding: 32,
      gap: 16,
      minHeight: 360,
    },
  };
  root.backgroundImage = {
    assetId: "00000000-0000-4000-a000-000000000001",
    fit: "cover",
    position: { x: 50, y: 50 },
    mobile: { fit: "contain", position: { x: 75, y: 10 } },
    overlay: { color: "#102e3b", opacity: 60 },
  };
  const text = createWebsiteElement("text", "el_text");
  if (text.type !== "text") throw Error("text expected");
  text.text = "Mupu Viajes";
  text.appearance = {
    ...text.appearance,
    fontSize: 40,
    lineHeight: 1.15,
    mobile: { fontSize: 28, lineHeight: 1.35, textAlign: "center" },
  };
  text.inlineStyles = [
    {
      from: 0,
      to: 4,
      style: { fontWeight: 700, mobile: { fontSize: 32, lineHeight: 1.5 } },
    },
  ];
  const button = createWebsiteElement("button", "el_button");
  if (button.type !== "button") throw Error("button expected");
  button.href = "#consulta";
  const image = createWebsiteElement("image", "el_image");
  if (image.type !== "image") throw Error("image expected");
  image.assetId = "00000000-0000-4000-a000-000000000002";
  image.alt = "Foto";
  image.fit = "contain";
  image.aspectRatio = "4:3";
  root.children = [text, button, image];
  doc.pages[0].elements = [root];
  doc.pages.push({
    id: "pg_destination",
    title: "Viajes",
    path: "/viajes",
    elements: [],
  });
  const clipboard = copyWebsiteElement(
    "site",
    doc,
    doc.pages[0].id,
    "page",
    root.id,
  )!;
  return { doc, root, text, button, clipboard };
}
function paste(
  doc: WebsiteDocument,
  clipboard: ReturnType<typeof fixture>["clipboard"],
  parentId: string | null = null,
  region: "page" | "header" | "footer" = "page",
) {
  const command = createWebsitePasteCommand({
    siteId: "site",
    document: doc,
    clipboard,
    target: { pageId: "pg_destination", region, parentId },
  });
  const result = executeWebsiteCommand(doc, command);
  return { command, result };
}
function withoutIds(element: WebsiteElement): unknown {
  const { id, ...rest } = element;
  void id;
  return element.type === "container"
    ? { ...rest, children: element.children.map(withoutIds) }
    : rest;
}
function ids(element: WebsiteElement): string[] {
  return [
    element.id,
    ...(element.type === "container" ? element.children.flatMap(ids) : []),
  ];
}

describe("website element clipboard", () => {
  it("copies the complete subtree and keeps its images, visibility and both responsive variants on another page", () => {
    const { doc, root, clipboard } = fixture();
    const original = structuredClone(doc);
    const { result, command } = paste(doc, clipboard);
    expect(result.ok).toBe(true);
    expect(withoutIds(command.element)).toEqual(withoutIds(root));
    expect(ids(command.element).some((id) => ids(root).includes(id))).toBe(
      false,
    );
    expect(websiteDocumentSchema.parse(result.document)).toEqual(
      result.document,
    );
    expect(websiteAssetIds(result.document)).toEqual(websiteAssetIds(doc));
    expect(doc).toEqual(original);
    expect(result.document.pages[0]).toEqual(doc.pages[0]);
  });
  it("captures an independent snapshot that survives edits and removal of its source", () => {
    const { doc, root, text, clipboard } = fixture();
    const snapshot = structuredClone(clipboard);
    text.text = "Modificado";
    root.layout.mobile.padding = 90;
    doc.pages[0].elements = [];
    const { command, result } = paste(doc, clipboard);
    expect(result.ok).toBe(true);
    expect(withoutIds(command.element)).toEqual(withoutIds(snapshot.element));
    expect(clipboard).toEqual(snapshot);
  });
  it("copies a nested text element with its character formatting and pastes it after another child", () => {
    const { doc, root, text } = fixture();
    const clipboard = copyWebsiteElement(
      "site",
      doc,
      doc.pages[0].id,
      "page",
      text.id,
    )!;
    const command = createWebsitePasteCommand({
      siteId: "site",
      document: doc,
      clipboard,
      target: websitePasteTarget(
        doc.pages[0].elements,
        doc.pages[0].id,
        "page",
        "el_button",
      ),
    });
    const result = executeWebsiteCommand(doc, command);
    expect(result.ok).toBe(true);
    expect(command.element.id).not.toBe(text.id);
    expect(withoutIds(command.element)).toEqual(withoutIds(text));
    const parent = result.document.pages[0].elements[0];
    expect(
      parent.type === "container" && parent.children.map((n) => n.id),
    ).toEqual(["el_text", "el_button", command.element.id, "el_image"]);
    expect(root.children).toHaveLength(3);
  });
  it("pastes repeated sections as siblings and gives every descendant a fresh ID", () => {
    const { doc, clipboard } = fixture();
    const first = paste(doc, clipboard);
    if (!first.result.ok) throw Error(first.result.error);
    const target = websitePasteTarget(
      first.result.document.pages[1].elements,
      "pg_destination",
      "page",
      first.command.element.id,
    );
    const second = createWebsitePasteCommand({
      siteId: "site",
      document: first.result.document,
      clipboard,
      target,
    });
    const result = executeWebsiteCommand(first.result.document, second);
    expect(result.ok).toBe(true);
    expect(result.document.pages[1].elements).toHaveLength(2);
    const all = result.document.pages.flatMap((p) => p.elements.flatMap(ids));
    expect(new Set(all).size).toBe(all.length);
    expect(second.element.anchor).toBe("consulta-copia");
  });
  it("places normal paste after a selected element and supports explicit paste inside a selected container", () => {
    const { doc, root, clipboard } = fixture();
    const after = websitePasteTarget(
      doc.pages[0].elements,
      doc.pages[0].id,
      "page",
      root.id,
    );
    const inside = websitePasteTarget(
      doc.pages[0].elements,
      doc.pages[0].id,
      "page",
      root.id,
      true,
    );
    const leaf = websitePasteTarget(
      doc.pages[0].elements,
      doc.pages[0].id,
      "page",
      "el_text",
    );
    expect(after).toMatchObject({ parentId: null, index: 1 });
    expect(inside).toMatchObject({ parentId: root.id });
    expect(leaf).toMatchObject({ parentId: root.id, index: 1 });
    const command = createWebsitePasteCommand({
      siteId: "site",
      document: doc,
      clipboard,
      target: inside,
    });
    const result = executeWebsiteCommand(doc, command);
    expect(result.ok).toBe(true);
    const parent = result.document.pages[0].elements[0];
    expect(parent.type === "container" && parent.children).toHaveLength(4);
  });
  it("renames colliding anchors without breaking links within the copied section", () => {
    const { doc, clipboard, root } = fixture();
    doc.pages[1].elements = [
      {
        ...createWebsiteElement("text"),
        type: "text",
        tag: "p",
        text: "Destino",
        anchor: "consulta",
      },
    ];
    let first = paste(doc, clipboard);
    expect(first.command.element.anchor).toBe("consulta-copia");
    expect(
      first.command.element.type === "container" &&
        first.command.element.children[1],
    ).toMatchObject({ href: "#consulta-copia" });
    first = paste(first.result.document, clipboard);
    expect(first.command.element.anchor).toBe("consulta-copia-2");
    expect(root.anchor).toBe("consulta");
    expect(websitePublicationIssues(first.result.document)).toEqual([]);
  });
  it("reserves shared anchors and checks all pages before pasting into header/footer", () => {
    const { doc, clipboard, root, button } = fixture();
    root.anchor = "origen";
    button.href = "#origen";
    doc.shared = {
      header: [
        {
          ...createWebsiteElement("text"),
          type: "text",
          tag: "p",
          text: "Cabecera",
          anchor: "consulta",
        },
      ],
      footer: [],
    };
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    const first = paste(doc, clipboard);
    expect(first.command.element.anchor).toBe("consulta-copia");
    expect(first.result.ok).toBe(true);
    doc.shared.header[0].anchor = null;
    root.anchor = "consulta";
    button.href = "#consulta";
    const shared = paste(doc, clipboard, null, "footer");
    expect(shared.command.element.anchor).toBe("consulta-copia");
    expect(shared.result.ok).toBe(true);
  });
  it("keeps generated anchors within the maximum length even after repeated collisions", () => {
    const { doc, root } = fixture();
    root.anchor = "a".repeat(80);
    const clipboard = copyWebsiteElement(
      "site",
      doc,
      doc.pages[0].id,
      "page",
      root.id,
    )!;
    doc.pages[1].elements = [
      {
        ...createWebsiteElement("text"),
        type: "text",
        tag: "p",
        text: "Destino",
        anchor: root.anchor,
      },
    ];
    const { command, result } = paste(doc, clipboard);
    expect(command.element.anchor).toHaveLength(80);
    expect(command.element.anchor).toMatch(/-copia$/);
    expect(result.ok).toBe(true);
  });
  it("preserves original destinations outside the copy and redirects source-local anchors including query strings", () => {
    const { doc, root } = fixture();
    if (root.type !== "container") throw Error("container expected");
    const hrefs = [
      "#fuera",
      "/?campana=1#consulta",
      "/viajes#otro",
      "https://example.com/#consulta",
    ];
    root.children = hrefs.map((href, index) => ({
      ...createWebsiteElement("button", `el_link_${index}`),
      type: "button",
      text: "Visitar",
      href,
    }));
    const clipboard = copyWebsiteElement(
      "site",
      doc,
      doc.pages[0].id,
      "page",
      root.id,
    )!;
    const { command } = paste(doc, clipboard);
    expect(
      command.element.type === "container" &&
        command.element.children.map((n) => n.type === "button" && n.href),
    ).toEqual([
      "/#fuera",
      "/viajes?campana=1#consulta",
      "/viajes#otro",
      "https://example.com/#consulta",
    ]);
  });
  it("updates outgoing page paths if their destination is renamed after copying", () => {
    const { doc, root, button } = fixture();
    button.href = "/viajes?desde=inicio#otro";
    const clipboard = copyWebsiteElement(
      "site",
      doc,
      doc.pages[0].id,
      "page",
      root.id,
    )!;
    doc.pages[1].path = "/destinos";
    const { command } = paste(doc, clipboard);
    expect(
      command.element.type === "container" && command.element.children[1],
    ).toMatchObject({ href: "/destinos?desde=inicio#otro" });
  });
  it("keeps shared relative links contextual when copying out of shared regions", () => {
    const { doc, root, button } = fixture();
    button.href = "#fuera";
    doc.shared = { header: [root], footer: [] };
    doc.pages[0].elements = [];
    const clipboard = copyWebsiteElement(
      "site",
      doc,
      doc.pages[0].id,
      "header",
      root.id,
    )!;
    expect(paste(doc, clipboard).command.element).toMatchObject({
      children: [
        expect.anything(),
        expect.objectContaining({ href: "#fuera" }),
        expect.anything(),
      ],
    });
  });
  it("rejects another site's clipboard and a missing destination without mutating either snapshot", () => {
    const { doc, clipboard } = fixture();
    const before = structuredClone(clipboard);
    expect(() =>
      createWebsitePasteCommand({
        siteId: "other",
        document: doc,
        clipboard,
        target: { pageId: "pg_destination", region: "page", parentId: null },
      }),
    ).toThrow("otro sitio");
    expect(() =>
      createWebsitePasteCommand({
        siteId: "site",
        document: doc,
        clipboard,
        target: { pageId: "pg_missing", region: "page", parentId: null },
      }),
    ).toThrow("destino");
    expect(
      copyWebsiteElement("site", doc, doc.pages[0].id, "page", "el_missing"),
    ).toBeNull();
    expect(clipboard).toEqual(before);
  });
  it.each([-1, 100, 1.5])(
    "rejects an invalid insertion position %s atomically",
    (index) => {
      const { doc, clipboard } = fixture();
      const command = createWebsitePasteCommand({
        siteId: "site",
        document: doc,
        clipboard,
        target: {
          pageId: "pg_destination",
          region: "page",
          parentId: null,
          index,
        },
      });
      const result = executeWebsiteCommand(doc, command);
      expect(result.ok).toBe(false);
      expect(result.document).toBe(doc);
    },
  );
  it("rejects a full destination and excessive nesting while keeping the clipboard available", () => {
    const { doc, clipboard } = fixture();
    doc.pages[1].elements = Array.from({ length: 40 }, () =>
      createWebsiteElement("text"),
    );
    const original = structuredClone(doc);
    expect(paste(doc, clipboard).result.document).toBe(doc);
    expect(doc).toEqual(original);
    const root = createWebsiteElement("container");
    if (root.type !== "container") throw Error("container expected");
    doc.pages[1].elements = [root];
    let parent = root;
    for (let level = 1; level < 7; level++) {
      const child = createWebsiteElement("container");
      if (child.type !== "container") throw Error("container expected");
      parent.children = [child];
      parent = child;
    }
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(true);
    const result = paste(doc, clipboard, parent.id).result;
    expect(result.ok).toBe(false);
    expect(result.document).toBe(doc);
  });
  it("undoes and redoes a paste as one operation without reverting the source", () => {
    const { doc, clipboard } = fixture();
    const { result } = paste(doc, clipboard);
    expect(result.ok).toBe(true);
    let history = websiteHistoryReducer(
      { past: [], present: doc, future: [] },
      { type: "commit", document: result.document },
    );
    history = websiteHistoryReducer(history, { type: "undo" });
    expect(history.present).toEqual(doc);
    history = websiteHistoryReducer(history, { type: "redo" });
    expect(history.present).toEqual(result.document);
    expect(history.present.pages[0]).toEqual(doc.pages[0]);
  });
});
