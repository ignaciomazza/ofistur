import type {
  WebsiteDocument,
  WebsiteElement,
  WebsiteElementType,
  WebsiteRegion,
} from "@/types/websites";
import { websiteRegionElements } from "./regions";

export function websiteElementId() {
  return `el_${crypto.randomUUID()}`;
}
export function websitePageId() {
  return `pg_${crypto.randomUUID()}`;
}

export function createWebsiteElement(
  type: WebsiteElementType,
  id = websiteElementId(),
): WebsiteElement {
  const base = {
    id,
    label: {
      container: "Contenedor",
      text: "Texto",
      image: "Imagen",
      button: "Botón",
    }[type],
    anchor: null,
    layout: {
      flow: "column" as const,
      columns: 2,
      gap: 24,
      padding: 24,
      maxWidth: null,
      align: "stretch" as const,
      mobile: { flow: "column" as const, columns: 1 },
    },
    appearance: {
      background: null,
      color: null,
      radius: 0,
      fontSize: null,
      textAlign: "left" as const,
    },
  };
  switch (type) {
    case "container":
      return { ...base, type, children: [] };
    case "text":
      return {
        ...base,
        type,
        text: "Escribí tu texto",
        tag: "p",
        layout: { ...base.layout, padding: 0 },
      };
    case "image":
      return {
        ...base,
        type,
        assetId: null,
        alt: "",
        layout: { ...base.layout, padding: 0 },
      };
    case "button":
      return {
        ...base,
        type,
        text: "Conocer más",
        href: "",
        appearance: { ...base.appearance, radius: 8 },
        layout: { ...base.layout, padding: 0 },
      };
  }
}

export function createWebsiteDocument(name: string): WebsiteDocument {
  const text = (
    label: string,
    content: string,
    tag: "p" | "h1" | "h2" = "p",
  ): WebsiteElement => ({
    ...createWebsiteElement("text"),
    type: "text",
    label,
    text: content,
    tag,
  });
  const hero = createWebsiteElement("container");
  const contact = createWebsiteElement("container");
  if (hero.type !== "container" || contact.type !== "container")
    throw new Error("Invalid container factory");
  hero.label = "Presentación";
  hero.layout.padding = 64;
  hero.layout.gap = 28;
  hero.children = [
    text("Nombre de la agencia", name),
    text("Título principal", "Tu próximo viaje empieza acá.", "h1"),
    text(
      "Presentación de la agencia",
      "Contanos qué viaje tenés en mente. Nuestro equipo te acompaña a planificarlo.",
    ),
    {
      ...createWebsiteElement("button"),
      type: "button",
      label: "Ir a consultas",
      text: "Hablemos de tu viaje",
      href: "#consultas",
    },
  ];
  contact.label = "Consultas";
  contact.anchor = "consultas";
  contact.layout.padding = 64;
  contact.appearance.background = "#e9f0f2";
  contact.children = [
    text("Título de contacto", "Planifiquemos tu viaje", "h2"),
    text(
      "Información de contacto",
      "Agregá acá los canales de contacto de tu agencia.",
    ),
  ];
  return {
    schemaVersion: 1,
    name,
    theme: {
      background: "#fbfaf7",
      color: "#172e35",
      accent: "#036b82",
      font: "sans",
    },
    pages: [
      {
        id: websitePageId(),
        title: "Inicio",
        path: "/",
        elements: [hero, contact],
      },
    ],
  };
}

export function findWebsiteElement(
  document: WebsiteDocument,
  pageId: string,
  id: string,
  region: WebsiteRegion = "page",
): WebsiteElement | null {
  const find = (items: WebsiteElement[]): WebsiteElement | null => {
    for (const item of items) {
      if (item.id === id) return item;
      if (item.type === "container") {
        const child = find(item.children);
        if (child) return child;
      }
    }
    return null;
  };
  return find(websiteRegionElements(document, pageId, region));
}

export function findWebsiteElementParent(
  elements: WebsiteElement[],
  id: string,
  parent: WebsiteElement | null = null,
): WebsiteElement | null {
  for (const element of elements) {
    if (element.id === id) return parent;
    if (element.type === "container") {
      const found = findWebsiteElementParent(element.children, id, element);
      if (found) return found;
    }
  }
  return null;
}
