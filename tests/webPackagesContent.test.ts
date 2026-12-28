import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createPackageContent,
  packageContentSchema,
  packagePublicationIssues,
  packageAvailable,
  packageLabels,
  packageInquiry,
  packageToday,
} from "@/lib/web-packages/content";
import { packageDesign } from "@/lib/web-packages/templates";
import {
  resolvePackagePage,
  repeatPackageElement,
} from "@/lib/web-packages/bindings";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import {
  websiteDocumentSchema,
  websitePublicationIssues,
} from "@/lib/websites/document";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import type { WebPackageView } from "@/types/webPackages";
const id = "11111111-1111-4111-8111-111111111111";
function ready() {
  const c = createPackageContent();
  Object.assign(c, {
    title: "Viaje a prueba",
    summary: "Una propuesta de viaje para descubrir nuevos paisajes.",
    destination: "Patagonia",
    coverAssetId: id,
    coverAlt: "Un lago entre montañas",
    scope: "Se prepara un viaje a medida con el vendedor.",
  });
  c.duration.mode = "ON_REQUEST";
  c.schedule.mode = "ON_REQUEST";
  c.pricing.mode = "ON_REQUEST";
  c.contact.whatsapp = "5491134224808";
  return c;
}
describe("package content and safe publication", () => {
  it("saves incomplete drafts but requires explicit choices to publish", () => {
    const c = createPackageContent();
    expect(packageContentSchema.parse(c)).toEqual(c);
    expect(packagePublicationIssues(c).length).toBeGreaterThan(5);
    expect(packagePublicationIssues(ready())).toEqual([]);
  });
  it("validates duration without assuming days equal nights plus one", () => {
    const c = ready();
    c.duration = { mode: "EXACT", days: 1, nights: 0 };
    expect(packagePublicationIssues(c)).toEqual([]);
    c.duration.days = null;
    c.duration.nights = null;
    expect(packagePublicationIssues(c)).toContain(
      "Indicá una cantidad positiva de días o noches.",
    );
    c.duration.days = 2;
    c.duration.nights = 3;
    expect(packageContentSchema.safeParse(c).success).toBe(false);
  });
  it("keeps decimal prices as strings and requires basis conditions", () => {
    const c = ready();
    c.pricing = {
      mode: "FROM",
      amount: "1250.25",
      currency: "USD",
      basis: "PER_PERSON",
      conditions: "",
    };
    expect(packagePublicationIssues(c)).toHaveLength(1);
    c.pricing.conditions =
      "Por persona en base doble, con impuestos incluidos.";
    expect(packagePublicationIssues(c)).toEqual([]);
    expect(packageContentSchema.parse(c).pricing.amount).toBe("1250.25");
    c.pricing.currency = null;
    expect(packagePublicationIssues(c)).toContain(
      "Elegí la moneda de la tarifa.",
    );
    c.pricing.currency = "USD";
    expect(packageLabels(c).price).toContain("USD 1.250,25");
    for (const amount of ["-1", "1e3", "1.234", "1,25", "Infinity"]) {
      c.pricing.amount = amount;
      expect(packageContentSchema.safeParse(c).success).toBe(false);
    }
    c.pricing.amount = "0";
    expect(packagePublicationIssues(c).length).toBeGreaterThan(0);
  });
  it("rejects impossible and reversed dates and excludes expired proposals at read time", () => {
    const c = ready();
    c.schedule = {
      mode: "FIXED",
      departures: [{ date: "2027-01-10", returnDate: "2027-01-20" }],
      periods: [],
    };
    expect(packageAvailable(c, "2027-01-09")).toBe(true);
    expect(packageAvailable(c, "2027-01-11")).toBe(false);
    c.schedule.departures[0].returnDate = "2027-01-01";
    expect(packageContentSchema.safeParse(c).success).toBe(false);
    c.schedule.departures[0] = { date: "2027-02-31", returnDate: "" };
    expect(packageContentSchema.safeParse(c).success).toBe(false);
    c.schedule = {
      mode: "SEASON",
      departures: [],
      periods: [{ from: "2027-01-01", to: "2027-03-31" }],
    };
    expect(packageAvailable(c, "2027-03-31")).toBe(true);
    expect(packageAvailable(c, "2027-04-01")).toBe(false);
    expect(packageToday(new Date("2027-01-01T01:00:00Z"))).toBe("2026-12-31");
  });
  it("does not turn unknown services into inclusions or exclusions", () => {
    const c = ready();
    c.services = [
      { name: "Vuelo", status: "UNKNOWN", detail: "Pendiente interno" },
      { name: "Traslados", status: "INCLUDED", detail: "Aeropuerto al hotel" },
      { name: "Actividad", status: "ON_REQUEST", detail: "Consultar" },
    ];
    const labels = packageLabels(c);
    expect(labels.inclusions).toContain("Traslados");
    expect(labels.inclusions).not.toContain("Vuelo");
    expect(labels.exclusions).not.toContain("Vuelo");
    expect(labels.onRequest).toContain("Actividad");
  });
  it("generates an encoded WhatsApp consultation with package and canonical URL", () => {
    const p = { id, slug: "viaje", content: ready() };
    p.content.title = "Viaje & amigos";
    const url = new URL(
      packageInquiry(p, "http://localhost:3110/w/site/viajes/viaje"),
    );
    expect(url.origin).toBe("https://wa.me");
    expect(url.pathname).toBe("/5491134224808");
    expect(url.searchParams.get("text")).toContain("Viaje & amigos");
    expect(url.searchParams.get("text")).toContain(
      "http://localhost:3110/w/site/viajes/viaje",
    );
  });
});
describe("editable package templates", () => {
  it("validates as ordinary elements and resolves card and detail from one data record", () => {
    const doc = createWebsiteDocument("Prueba");
    const design = packageDesign(doc);
    expect(design.catalog.layout.columns).toBe(3);
    doc.pages[0].elements = [design.catalog];
    doc.pages.push(
      {
        id: "pg_catalog",
        path: "/viajes",
        title: "Catálogo",
        elements: [createWebsiteElement("text")],
      },
      design.page,
    );
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    expect(websitePublicationIssues(doc)).toEqual([]);
    const p: WebPackageView = { id, slug: "viaje", content: ready() };
    for (const path of ["/", "/viajes/viaje"]) {
      const html = renderToStaticMarkup(
        createElement(WebsiteRenderer, {
          document: doc,
          path,
          packages: [p],
          canonicalBaseUrl: "http://localhost/w/site",
        }),
      );
      expect(html).toContain("Viaje a prueba");
      expect(html).toContain(id);
      expect(html).not.toContain("Pendiente interno");
    }
    expect(resolvePackagePage(doc, "/viajes/ausente", [p])).toBeNull();
    expect(resolvePackagePage(doc, design.page.path, [p])).toBeNull();
    p.content.title = "Título actualizado";
    expect(
      renderToStaticMarkup(
        createElement(WebsiteRenderer, { document: doc, packages: [p] }),
      ),
    ).toContain("Título actualizado");
    expect(JSON.stringify(doc)).not.toContain("Título actualizado");
  });
  it("includes draft cards only in private preview and keeps inactive packages out", () => {
    const doc = createWebsiteDocument("Catálogo");
    const { catalog } = packageDesign(doc);
    doc.pages[0].elements = [catalog];
    const packages: WebPackageView[] = (
      ["DRAFT", "PUBLISHED", "PAUSED", "ARCHIVED"] as const
    ).map((status) => ({
      id: status,
      slug: status.toLowerCase(),
      status,
      content: { ...ready(), title: status },
    }));
    const preview = renderToStaticMarkup(
      createElement(WebsiteRenderer, {
        document: doc,
        packages,
        includeDraftPackages: true,
      }),
    );
    expect(preview).toContain('href="/viajes/draft"');
    expect(preview).toContain("PUBLISHED");
    expect(preview).not.toContain("PAUSED");
    expect(preview).not.toContain("ARCHIVED");
    const publicHtml = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: doc, packages }),
    );
    expect(publicHtml).toContain("PUBLISHED");
    expect(publicHtml).not.toContain("DRAFT");
    expect(publicHtml).not.toContain("/viajes/draft");
  });
  it("previews drafts with pending dates and excludes the current card from related trips", () => {
    const doc = createWebsiteDocument("Viajes");
    const { page } = packageDesign(doc);
    doc.pages.push(page);
    const packages: WebPackageView[] = ["sur", "norte", "costa"].map(
      (slug) => ({
        id: slug,
        slug,
        status: "DRAFT",
        content: { ...ready(), title: slug },
      }),
    );
    packages[1].content.schedule.mode = "UNCONFIRMED";
    const detail = renderToStaticMarkup(
      createElement(WebsiteRenderer, {
        document: doc,
        packages,
        path: "/viajes/sur",
        includeDraftPackages: true,
      }),
    );
    expect(detail).toContain('href="/viajes/norte"');
    expect(detail).toContain('href="/viajes/costa"');
    expect(detail).not.toContain('href="/viajes/sur"');
  });
  it("limits and filters collections while keeping runtime identities unique", () => {
    const doc = createWebsiteDocument("Catálogo");
    const { catalog } = packageDesign(doc);
    catalog.packageCollection = { featuredOnly: true, limit: 1 };
    doc.pages[0].elements = [catalog];
    const one = { id, slug: "uno", content: ready() },
      two = {
        id: "22222222-2222-4222-8222-222222222222",
        slug: "dos",
        content: { ...ready(), title: "Segundo", featured: true },
      };
    const html = renderToStaticMarkup(
      createElement(WebsiteRenderer, { document: doc, packages: [one, two] }),
    );
    expect(html).toContain("Segundo");
    expect(html).not.toContain("Viaje a prueba");
    const ids = [...html.matchAll(/data-website-node="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(new Set(ids).size).toBe(ids.length);
    const copy = repeatPackageElement(catalog.children[0], one);
    expect(copy.layout).toEqual(catalog.children[0].layout);
  });
  it("rejects wrong bindings and nested collections without affecting legacy documents", () => {
    const doc = createWebsiteDocument("Anterior");
    expect(websiteDocumentSchema.parse(doc)).toEqual(doc);
    const { catalog, page } = packageDesign(doc);
    doc.pages[0].elements = [catalog];
    doc.pages.push(page);
    catalog.children[0].packageField = "cover";
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
    delete catalog.children[0].packageField;
    if (catalog.children[0].type === "container")
      catalog.children[0].packageCollection = { featuredOnly: false, limit: 3 };
    expect(websiteDocumentSchema.safeParse(doc).success).toBe(false);
  });
});
