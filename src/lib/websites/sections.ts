import { packageDesign } from "@/lib/web-packages/templates";
import type { WebsiteDocument, WebsiteElement } from "@/types/websites";
import { createWebsiteElement } from "./elements";

export const WEBSITE_SECTIONS = [
  {
    key: "packages",
    name: "Catálogo de paquetes",
    description: "Tarjetas conectadas con tus propuestas",
  },
  {
    key: "navigation",
    name: "Navegación",
    description: "Marca y enlaces a tus páginas",
  },
  {
    key: "hero",
    name: "Portada",
    description: "Presentación, foto y llamada a la acción",
  },
  {
    key: "cards",
    name: "Tres propuestas",
    description: "Grilla de imágenes, textos y botones",
  },
  {
    key: "story",
    name: "Imagen y texto",
    description: "Una sección para contar tu historia",
  },
  {
    key: "contact",
    name: "Contacto",
    description: "Una invitación a conversar",
  },
  {
    key: "footer",
    name: "Pie de página",
    description: "Nombre de la agencia y navegación",
  },
] as const;
export type WebsiteSectionKey = (typeof WEBSITE_SECTIONS)[number]["key"];
type Container = Extract<WebsiteElement, { type: "container" }>;

function box(label: string, children: WebsiteElement[], grid = 0): Container {
  const node = createWebsiteElement("container") as Container;
  node.label = label;
  node.children = children;
  node.layout = {
    ...node.layout,
    padding: 0,
    gap: 24,
    ...(grid ? { flow: "grid", columns: grid } : {}),
  };
  return node;
}
function text(
  label: string,
  content: string,
  tag: "h1" | "h2" | "h3" | "p" = "p",
): WebsiteElement {
  return {
    ...createWebsiteElement("text"),
    type: "text",
    label,
    text: content,
    tag,
  };
}
function button(content: string, href: string): WebsiteElement {
  const node = {
    ...createWebsiteElement("button"),
    type: "button" as const,
    label: content,
    text: content,
    href,
  };
  node.appearance.radius = 4;
  return node;
}
function image(label: string): WebsiteElement {
  return {
    ...createWebsiteElement("image"),
    type: "image",
    label,
    alt: "",
    assetId: null,
    fit: "cover",
    aspectRatio: "4:3",
  };
}

/** Presets are ordinary editable elements, with fresh identities on every insertion. */
export function createWebsiteSection(
  key: WebsiteSectionKey,
  document: WebsiteDocument,
): WebsiteElement {
  if (key === "packages") return packageDesign(document).catalog;
  const destination =
    document.pages.find((page) => page.path !== "/" && !page.packageTemplate)
      ?.path ?? "/";
  const links = () =>
    document.pages
      .filter((p) => !p.packageTemplate)
      .map((page) => {
        const node = button(page.title, page.path);
        node.appearance = {
          ...node.appearance,
          background: "#f2f4f1",
          color: "#193d37",
          radius: 3,
          fontSize: 14,
        };
        return node;
      });
  const navigation = (label: string) => {
    const node = box(label, links(), Math.min(document.pages.length, 4));
    node.layout.gap = 8;
    node.layout.mobile = {
      flow: "grid",
      columns: Math.min(document.pages.length, 3),
    };
    return node;
  };
  let section: Container;
  switch (key) {
    case "navigation":
      section = box(
        "Navegación",
        [
          text("Marca", document.name, "h3"),
          navigation("Enlaces de navegación"),
        ],
        2,
      );
      section.layout.align = "center";
      section.layout.mobile = { flow: "column", columns: 1 };
      break;
    case "hero": {
      const intro = box("Contenido de portada", [
        text("Antetítulo", "VIAJES CON TU SELLO"),
        text("Título de portada", "Hay un viaje que se parece a vos.", "h1"),
        text(
          "Descripción de portada",
          "Elegí tu próximo destino. Te acompañamos a encontrar la experiencia que estás buscando.",
        ),
        button("Explorar viajes", destination),
      ]);
      intro.layout.align = "start";
      section = box("Portada", [intro, image("Foto de portada")], 2);
      section.layout.align = "center";
      break;
    }
    case "cards":
      section = box("Propuestas", [
        text("Título de propuestas", "Un mundo por descubrir", "h2"),
        text(
          "Introducción de propuestas",
          "Ideas para inspirar tu próxima aventura. Consultá al equipo por fechas y disponibilidad.",
        ),
        box(
          "Grilla de propuestas",
          ["Naturaleza", "Escapadas", "Nuevos horizontes"].map((name) =>
            box(`Propuesta · ${name}`, [
              image(`Foto · ${name}`),
              text(`Título · ${name}`, name, "h3"),
              text(
                `Descripción · ${name}`,
                "Un destino para vivir a tu manera. Nuestro equipo te ayuda a planificar cada detalle.",
              ),
              button(`Conocer ${name.toLowerCase()}`, destination),
            ]),
          ),
          3,
        ),
      ]);
      break;
    case "story":
      section = box(
        "Imagen y texto",
        [
          image("Foto de la sección"),
          box("Nuestra historia", [
            text("Antetítulo de historia", "CERCA EN CADA PASO"),
            text("Título de historia", "Un equipo que viaja con vos.", "h2"),
            text(
              "Historia de la agencia",
              "Los mejores viajes empiezan con una conversación. Contanos qué te inspira y diseñemos juntos una experiencia para recordar.",
            ),
            button("Conocé la agencia", destination),
          ]),
        ],
        2,
      );
      section.layout.align = "center";
      break;
    case "contact":
      section = box("Invitación a conversar", [
        text(
          "Título de consulta",
          "Tu próximo viaje empieza con una charla.",
          "h2",
        ),
        text(
          "Detalle de consulta",
          "Contanos adónde querés ir, con quién viajás y cuándo. Un vendedor te ayudará a darle forma.",
        ),
        button("Hablemos de tu viaje", destination),
      ]);
      section.appearance.background = "#edf2ee";
      section.layout.maxWidth = null;
      break;
    case "footer":
      section = box("Pie de página", [
        text("Marca del pie", document.name, "h3"),
        navigation("Enlaces del pie"),
        text("Nota del pie", "Cada gran viaje empieza con una idea."),
      ]);
      break;
  }
  section.layout = {
    ...section.layout,
    padding: key === "navigation" ? 24 : 48,
    maxWidth: key === "contact" ? null : 1200,
    selfAlign: "center",
  };
  return section;
}
