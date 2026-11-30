import type {
  WebsiteDocument,
  WebsiteElement,
  WebsitePage,
} from "@/types/websites";
import type { PackageField } from "@/types/webPackages";
import {
  createWebsiteElement,
  websitePageId,
  websiteElementId,
} from "@/lib/websites/elements";
type Box = Extract<WebsiteElement, { type: "container" }>;
export function packageDesign(document: WebsiteDocument) {
  const ink = document.theme.color,
    accent = document.theme.accent;
  const box = (label: string, children: WebsiteElement[], grid = 0): Box => {
    const node = createWebsiteElement("container") as Box;
    return {
      ...node,
      label,
      children,
      layout: {
        ...node.layout,
        flow: grid ? "grid" : "column",
        columns: grid || 1,
        gap: 24,
        padding: 0,
        maxWidth: null,
        align: "stretch",
        stackOnTablet: grid === 2,
        mobile: {
          flow: "column",
          columns: 1,
          gap: 22,
          padding: 0,
          maxWidth: null,
        },
      },
      appearance: { ...node.appearance, color: ink, radius: 0 },
    };
  };
  const text = (
    label: string,
    value: string,
    tag: "p" | "h1" | "h2" | "h3" = "p",
    size = 16,
    mobile = size,
    field?: PackageField,
  ): WebsiteElement => {
    const node = createWebsiteElement("text");
    return {
      ...node,
      type: "text",
      label,
      text: value,
      tag,
      ...(field ? { packageField: field } : {}),
      appearance: {
        ...node.appearance,
        color: ink,
        fontSize: size,
        fontFamily: tag === "p" ? "sans" : "serif",
        fontWeight: 400,
        lineHeight: tag === "p" ? 1.65 : 1.12,
        mobile: {
          fontSize: mobile,
          lineHeight: tag === "p" ? 1.65 : 1.15,
          textAlign: "left",
        },
      },
      layout: {
        ...node.layout,
        padding: 0,
        maxWidth: null,
        mobile: { ...node.layout.mobile, padding: 0, maxWidth: null },
      },
    };
  };
  const action = (
    label: string,
    href: string,
    field?: PackageField,
  ): Extract<WebsiteElement, { type: "button" }> => {
    const n = createWebsiteElement("button");
    return {
      ...n,
      type: "button",
      label,
      text: label,
      href,
      packageField: field,
      variant: "solid",
      appearance: {
        ...n.appearance,
        background: accent,
        color: "#ffffff",
        radius: 3,
        fontSize: 14,
        fontWeight: 500,
      },
      layout: {
        ...n.layout,
        padding: 0,
        width: 280,
        maxWidth: null,
        selfAlign: "start",
        mobile: { ...n.layout.mobile, width: 280, padding: 0, maxWidth: null },
      },
    };
  };
  const photo = (
    label: string,
    height: number,
    field: PackageField = "cover",
  ): WebsiteElement => {
    const n = createWebsiteElement("image");
    return {
      ...n,
      type: "image",
      label,
      packageField: field,
      assetId: null,
      alt: "Imagen del paquete",
      fit: "cover",
      layout: {
        ...n.layout,
        padding: 0,
        height,
        maxWidth: null,
        mobile: { ...n.layout.mobile, padding: 0, height: 260, maxWidth: null },
      },
      appearance: { ...n.appearance, radius: 0 },
    };
  };
  const notice = () => {
    const node = text(
      "Aviso de demostración",
      "Ejemplo local",
      "p",
      11,
      11,
      "notice",
    );
    node.appearance.color = accent;
    return node;
  };
  const card = box("Tarjeta de paquete", [
    photo("Portada del paquete", 300),
    notice(),
    text("Destino", "Destino", "p", 12, 11, "destination"),
    text("Nombre del paquete", "Tu próximo viaje", "h3", 32, 30, "title"),
    text(
      "Resumen del paquete",
      "Una propuesta para descubrir.",
      "p",
      15,
      14,
      "summary",
    ),
    text("Duración", "Duración a consultar", "p", 13, 13, "duration"),
    text("Tarifa", "Tarifa a consultar", "p", 14, 14, "price"),
    action("Conocer propuesta →", "/", "detailLink"),
  ]);
  card.layout.gap = 14;
  const cardAction = card.children.at(-1)!;
  if (cardAction.type === "button") cardAction.variant = "text";
  card.children.at(-1)!.appearance.color = accent;
  const catalog = box("Catálogo de paquetes", [card], 3);
  catalog.packageCollection = { featuredOnly: false, limit: 24 };
  catalog.layout.gap = 36;
  const hero = box(
    "Presentación del paquete",
    [
      box("Información principal", [
        notice(),
        text("Destino del viaje", "Destino", "p", 12, 11, "destination"),
        text("Título de la ficha", "Tu próximo viaje", "h1", 64, 44, "title"),
        text(
          "Resumen de la ficha",
          "Conocé los detalles de la propuesta.",
          "p",
          18,
          16,
          "summary",
        ),
        text(
          "Precio y condiciones",
          "Tarifa a consultar",
          "p",
          17,
          16,
          "price",
        ),
        action("Consultar este viaje ↗", "/contacto", "inquiryLink"),
      ]),
      photo("Foto principal de la ficha", 480),
    ],
    2,
  );
  hero.layout.align = "center";
  hero.layout.gap = 48;
  const facts = box(
    "Duración y salidas",
    [
      box("Duración del viaje", [
        text("Etiqueta de duración", "DURACIÓN", "p", 11),
        text("Detalle de duración", "A consultar", "p", 18, 16, "duration"),
      ]),
      box("Fechas del viaje", [
        text("Etiqueta de fechas", "FECHAS", "p", 11),
        text("Detalle de fechas", "A coordinar", "p", 18, 16, "schedule"),
      ]),
    ],
    2,
  );
  facts.appearance.background = "#edf1f6";
  facts.layout.padding = 24;
  facts.layout.mobile.padding = 20;
  const scope = box("Información de la propuesta", [
    text(
      "Presentación del recorrido",
      "El viaje, con más detalle.",
      "h2",
      42,
      32,
    ),
    text(
      "Descripción ampliada",
      "Consultá el recorrido con el equipo.",
      "p",
      16,
      15,
      "description",
    ),
    text(
      "Itinerario del viaje",
      "Consultá el recorrido con el equipo.",
      "p",
      15,
      14,
      "itinerary",
    ),
  ]);
  const included = box(
    "Servicios y alcance",
    [
      box("Incluido en la propuesta", [
        text("Título de incluidos", "Qué incluye", "h2", 34, 28),
        text(
          "Servicios incluidos",
          "Servicios a confirmar.",
          "p",
          15,
          14,
          "inclusions",
        ),
        text(
          "Servicios a consultar",
          "Servicios adicionales a consultar.",
          "p",
          14,
          14,
          "servicesOnRequest",
        ),
      ]),
      box("Adicionales de la propuesta", [
        text("Título de adicionales", "Para tener en cuenta", "h2", 34, 28),
        text(
          "Servicios no incluidos",
          "Consultá servicios adicionales.",
          "p",
          15,
          14,
          "exclusions",
        ),
        text(
          "Condiciones de la propuesta",
          "Consultá las condiciones con el equipo.",
          "p",
          14,
          14,
          "conditions",
        ),
      ]),
    ],
    2,
  );
  const gallery = box(
    "Galería del viaje",
    [
      photo("Galería 1", 280, "gallery1"),
      photo("Galería 2", 280, "gallery2"),
      photo("Galería 3", 280, "gallery3"),
    ],
    3,
  );
  const closing = box("Conversar con un vendedor", [
    text("Título de consulta", "¿Lo pensamos juntos?", "h2", 42, 32),
    text(
      "Orientación para la consulta",
      "Contanos con quién viajás y qué tenés en mente. El equipo te ayuda a definir los detalles.",
      "p",
      16,
      15,
    ),
    action("Hablar con el equipo ↗", "/contacto", "inquiryLink"),
  ]);
  closing.appearance.background = "#edf1f6";
  closing.layout.padding = 36;
  closing.layout.mobile.padding = 24;
  const fresh = (node: WebsiteElement): WebsiteElement => {
    const copy = structuredClone(node);
    copy.id = websiteElementId();
    if (copy.type === "container") copy.children = copy.children.map(fresh);
    return copy;
  };
  const relatedCatalog = fresh(catalog) as Box;
  relatedCatalog.packageCollection = {
    featuredOnly: false,
    limit: 2,
    excludeCurrent: true,
  };
  relatedCatalog.layout.columns = 2;
  const related = box("Otros paquetes", [
    text(
      "Título de propuestas relacionadas",
      "Seguí explorando.",
      "h2",
      42,
      32,
    ),
    relatedCatalog,
  ]);
  const content = box("Contenido de la ficha", [
    {
      ...action(
        "← Volver a destinos",
        document.pages.some((p) => p.path === "/viajes") ? "/viajes" : "/",
      ),
      variant: "text",
      appearance: { ...action("", "").appearance, color: ink },
    },
    hero,
    facts,
    scope,
    included,
    gallery,
    closing,
    related,
  ]);
  content.layout = {
    ...content.layout,
    padding: 48,
    gap: 48,
    maxWidth: 1200,
    mobile: { ...content.layout.mobile, padding: 24, gap: 32, maxWidth: 1200 },
  };
  const page: WebsitePage = {
    id: websitePageId(),
    title: "Ficha de paquetes",
    path: "/viajes/detalle",
    packageTemplate: true,
    elements: [content],
  };
  return { catalog, page };
}
