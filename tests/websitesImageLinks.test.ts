import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import {
  websiteDocumentSchema,
  websitePublicationIssues,
} from "@/lib/websites/document";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import {
  copyWebsiteElement,
  createWebsitePasteCommand,
} from "@/lib/websites/clipboard";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";

function fixture() {
  const doc = createWebsiteDocument("Imágenes con enlaces");
  const image = createWebsiteElement("image");
  if (image.type !== "image") throw Error("image expected");
  image.assetId = "00000000-0000-4000-a000-000000000001";
  image.alt = "Mupu Viajes · Inicio";
  doc.pages[0].elements.push(image);
  return { doc, image };
}
function render(doc: ReturnType<typeof fixture>["doc"], editing = false) {
  const html = renderToStaticMarkup(
    createElement(WebsiteRenderer, {
      document: doc,
      basePath: "/w/site",
      mediaBasePath: "/media",
      ...(editing ? { onSelect: () => undefined } : {}),
    }),
  );
  return { html, figure: html.match(/<figure[\s\S]*?<\/figure>/)![0] };
}
describe("linked website images", () => {
  it("keeps legacy unlinked images valid and unchanged", () => {
    const { doc } = fixture();
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    expect(websitePublicationIssues(doc)).toEqual([]);
    expect(render(doc).figure).not.toContain("<a");
  });
  it.each(["", "/", "#consultas", "https://wa.me/5491134224808"])(
    "accepts optional safe destination %s",
    (href) => {
      const { doc, image } = fixture();
      image.href = href;
      expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
      expect(websitePublicationIssues(doc)).toEqual([]);
    },
  );
  it.each([
    "javascript:alert(1)",
    "//example.com",
    "/%2fexample.com",
    "https://user:secret@example.com",
  ])("never renders an unsafe image link %s", (href) => {
    const { doc, image } = fixture();
    image.href = href;
    expect(
      websitePublicationIssues(doc).some((issue) => issue.includes("enlace")),
    ).toBe(true);
    expect(render(doc).figure).not.toContain("<a");
    expect(render(doc).figure).toContain("<img");
  });
  it("scopes image navigation to its public site and keeps its accessible description", () => {
    const { doc, image } = fixture();
    image.href = "/";
    const { figure } = render(doc);
    expect(figure).toMatch(/<a[^>]*href="\/w\/site"[^>]*><img/);
    expect(figure).toContain('alt="Mupu Viajes · Inicio"');
    expect(figure).toContain(`/media/${image.assetId}`);
    expect(render(doc, true).figure).not.toContain("<a");
  });
  it("validates pages and device-specific target anchors for linked images", () => {
    const { doc, image } = fixture();
    const hero = doc.pages[0].elements[0];
    if (hero.type === "container") {
      const action = hero.children.find((node) => node.type === "button");
      if (action?.type === "button") action.href = "/";
    }
    image.href = "/missing";
    expect(websitePublicationIssues(doc)).toContain(
      `${image.label}: la página de destino no existe.`,
    );
    image.href = "#consultas";
    const target = doc.pages[0].elements.find((n) => n.anchor === "consultas")!;
    target.visibility = { desktop: true, mobile: false };
    expect(websitePublicationIssues(doc)).toContain(
      `${image.label}: el ancla no está disponible en celular.`,
    );
    image.visibility = { desktop: true, mobile: false };
    expect(websitePublicationIssues(doc)).toEqual([]);
  });
  it("updates image destinations when a page is renamed, including shared logos", () => {
    const { doc, image } = fixture();
    image.href = "/viajes?origen=logo#consulta";
    doc.shared = { header: [image], footer: [] };
    doc.pages[0].elements.pop();
    doc.pages.push({
      id: "pg_trips",
      title: "Viajes",
      path: "/viajes",
      elements: [],
    });
    const result = executeWebsiteCommand(doc, {
      type: "page.update",
      pageId: "pg_trips",
      title: "Destinos",
      path: "/destinos",
    });
    expect(result.ok).toBe(true);
    expect(result.document.shared!.header[0]).toMatchObject({
      href: "/destinos?origen=logo#consulta",
    });
    expect(image.href).toBe("/viajes?origen=logo#consulta");
  });
  it("remaps copied image links to copied anchors without changing the source", () => {
    const { doc, image } = fixture();
    image.href = "#consultas";
    const target = doc.pages[0].elements.find((n) => n.anchor === "consultas")!;
    if (target.type !== "container") throw Error("container expected");
    doc.pages[0].elements.pop();
    target.children.push(image);
    const clipboard = copyWebsiteElement(
      "site",
      doc,
      doc.pages[0].id,
      "page",
      target.id,
    )!;
    const command = createWebsitePasteCommand({
      siteId: "site",
      document: doc,
      clipboard,
      target: { pageId: doc.pages[0].id, region: "page", parentId: null },
    });
    const result = executeWebsiteCommand(doc, command);
    expect(result.ok).toBe(true);
    expect(command.element).toMatchObject({ anchor: "consultas-copia" });
    expect(
      command.element.type === "container" && command.element.children.at(-1),
    ).toMatchObject({ href: "#consultas-copia" });
    expect(image.href).toBe("#consultas");
    expect(websitePublicationIssues(result.document)).toEqual([]);
  });
  it("marks exact current-page navigation without confusing an anchor action", () => {
    const { doc } = fixture();
    const nav = createWebsiteElement("button");
    if (nav.type !== "button") throw Error("button expected");
    nav.href = "/";
    doc.shared = { header: [nav], footer: [] };
    const { html } = render(doc);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain('href="#consultas"');
    expect(render(doc, true).html).not.toContain('aria-current="page"');
  });
});
