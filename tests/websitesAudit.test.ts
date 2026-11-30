import { describe, expect, it } from "vitest";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import { websitePublicationIssues } from "@/lib/websites/document";
import {
  createPackageContent,
  createPackageCopy,
  packageContentSchema,
  packageSlugSchema,
  packagePublicationIssues,
  publicPackageContent,
} from "@/lib/web-packages/content";
import { repeatPackageElements } from "@/lib/web-packages/bindings";
import { websiteSearchMatches } from "@/lib/websites/search";
import type { WebsiteElement } from "@/types/websites";

describe("website audit regressions", () => {
  it("preserves edited data in a new draft copy with a valid bounded address", () => {
    const source = createPackageContent();
    source.title = "Título editado";
    source.description =
      "Todos los detalles del borrador que todavía no se guardaron.";
    source.featured = true;
    const copy = createPackageCopy(
      source,
      "a".repeat(59) + "-b".repeat(10),
      "12345678",
    );
    expect(packageSlugSchema.safeParse(copy.slug).success).toBe(true);
    expect(copy.content.description).toBe(source.description);
    expect(copy.content.featured).toBe(false);
    expect(source.featured).toBe(true);
    copy.content.services[0].detail = "Cambio";
    expect(source.services[0].detail).toBe("");
  });
  it("finds Spanish titles without requiring accents or exact casing", () => {
    expect(websiteSearchMatches("Iguazú · Misiones", "  IGUAZU ")).toBe(true);
    expect(websiteSearchMatches("Duración mínima", "duracion")).toBe(true);
    expect(websiteSearchMatches("Argentina", "Italia")).toBe(false);
  });
  it("allows consultation after switching away from inconsistent hidden duration or dates", () => {
    const c = createPackageContent();
    c.duration = { mode: "EXACT", days: 2, nights: 3 };
    c.schedule = {
      mode: "FIXED",
      departures: [{ date: "2027-05-20", returnDate: "2027-05-10" }],
      periods: [],
    };
    expect(packageContentSchema.safeParse(c).success).toBe(false);
    c.duration.mode = c.schedule.mode = "ON_REQUEST";
    expect(packageContentSchema.safeParse(c).success).toBe(true);
    c.duration.mode = "EXACT";
    expect(packageContentSchema.safeParse(c).success).toBe(false);
  });
  it("removes internal notes and inactive commercial values from public data without mutating a draft", () => {
    const c = createPackageContent();
    c.duration = { mode: "ON_REQUEST", days: 2, nights: 3 };
    c.destinationOnRequest = true;
    c.destination = "Destino pendiente interno";
    c.pricing = {
      mode: "ON_REQUEST",
      amount: "999",
      currency: "USD",
      basis: "PER_PERSON",
      conditions: "Tarifa pendiente de revisar",
    };
    c.services[0].detail = "Nota interna sin confirmar";
    const before = structuredClone(c);
    const value = publicPackageContent(c, "2026-11-18");
    expect(value.services).toEqual([]);
    expect(value.pricing).toMatchObject({
      amount: "",
      currency: null,
      conditions: "",
    });
    expect(value.duration).toMatchObject({ days: null, nights: null });
    expect(value.destination).toBe("");
    expect(c).toEqual(before);
  });
  it("excludes departed dates and rejects unnamed confirmed services", () => {
    const c = createPackageContent();
    c.schedule = {
      mode: "FIXED",
      departures: [
        { date: "2020-01-01", returnDate: "" },
        { date: "2027-01-01", returnDate: "" },
      ],
      periods: [],
    };
    expect(
      publicPackageContent(c, "2026-11-18").schedule.departures.map(
        (d) => d.date,
      ),
    ).toEqual(["2027-01-01"]);
    c.services = [{ name: " ", status: "INCLUDED", detail: "Algo" }];
    expect(packagePublicationIssues(c)).toContain(
      "Completá el nombre de los servicios que querés mostrar.",
    );
  });
  function card() {
    const container = createWebsiteElement("container");
    if (container.type !== "container") throw Error("Container expected");
    container.anchor = "lista";
    container.packageCollection = { featuredOnly: false, limit: 2 };
    const title = createWebsiteElement("text");
    title.anchor = "tarjeta";
    const action = (href: string): WebsiteElement => ({
      ...createWebsiteElement("button"),
      type: "button",
      text: "Consultar",
      href,
    });
    container.children = [
      title,
      action("#tarjeta"),
      action("#consultas"),
      action("#lista"),
    ];
    return container;
  }
  it("namespaces only anchors owned by repeated pieces, including sibling links", () => {
    const node = card();
    const item = {
      id: "11111111-1111-4111-8111-111111111111",
      slug: "prueba",
      content: createPackageContent(),
    };
    const copies = repeatPackageElements(node.children, item);
    expect(copies[0].anchor).toBe(`package-${item.id}-tarjeta`);
    expect(copies[1]).toMatchObject({ href: `#package-${item.id}-tarjeta` });
    expect(copies[2]).toMatchObject({ href: "#consultas" });
    expect(copies[3]).toMatchObject({ href: "#lista" });
    expect(node.children[1]).toMatchObject({ href: "#tarjeta" });
  });
  it("rejects outside links to anchors that exist only inside repeated cards", () => {
    const doc = createWebsiteDocument("Prueba");
    doc.pages[0].elements.push(card());
    expect(websitePublicationIssues(doc)).toEqual([]);
    doc.pages[0].elements.push({
      ...createWebsiteElement("button"),
      type: "button",
      text: "Saltar a la tarjeta",
      href: "#tarjeta",
    });
    expect(
      websitePublicationIssues(doc).some((i) => i.includes("tarjeta repetida")),
    ).toBe(true);
  });
});
