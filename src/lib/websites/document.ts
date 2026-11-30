import { PACKAGE_FIELDS } from "@/types/webPackages";
import { z } from "zod";
import type { WebsiteDocument, WebsiteElement } from "@/types/websites";
import { websitePageElements } from "./regions";
import { websiteLayoutForDevice } from "./responsive";
import { visitVisibleWebsiteElements } from "./visibility";

export const ELEMENT_ID = /^el_[a-zA-Z0-9_-]{1,80}$/;
export const WEBSITE_LIMITS = {
  pages: 12,
  elements: 400,
  depth: 8,
  children: 40,
};
const color = z.string().regex(/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/);
const bounded = (max: number) => z.number().finite().min(0).max(max);

export function isSafeWebsiteHref(value: string): boolean {
  if (!value || /[\u0000-\u0020\\]/.test(value)) return false;
  if (value.startsWith("mailto:"))
    return /^mailto:[a-z0-9._+-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(
      value,
    );
  if (value.startsWith("tel:")) return /^tel:\+?[0-9]{5,16}$/.test(value);
  if (/^#[a-z][a-z0-9-]*$/.test(value)) return true;
  if (value.startsWith("/") && !value.startsWith("//")) {
    return !/%(?:2f|5c|0[0-9a-f]|1[0-9a-f])/i.test(value);
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

const layoutValues = {
  flow: z.enum(["column", "row", "grid"]),
  columns: z.number().int().min(1).max(6),
  gap: bounded(120),
  padding: bounded(160),
  maxWidth: z.number().int().min(1).max(4000).nullable(),
  align: z.enum(["start", "center", "end", "stretch"]),
  width: bounded(4000).nullable().optional(),
  minWidth: bounded(4000).nullable().optional(),
  height: bounded(4000).nullable().optional(),
  minHeight: bounded(4000).nullable().optional(),
  maxHeight: bounded(4000).nullable().optional(),
  selfAlign: z.enum(["start", "center", "end", "stretch"]).optional(),
  marginTop: bounded(240).optional(),
  marginBottom: bounded(240).optional(),
};
export const layoutSchema = z
  .object({
    ...layoutValues,
    stackOnTablet: z.boolean().optional(),
    mobile: z
      .object({
        ...z.object(layoutValues).partial().shape,
        flow: z.enum(["column", "row", "grid"]),
        columns: z.number().int().min(1).max(3),
      })
      .strict(),
  })
  .strict();
const textMetricsSchema = z
  .object({
    fontSize: z.number().finite().min(10).max(120).nullable(),
    lineHeight: z.number().finite().min(0.8).max(3).nullable(),
  })
  .strict();
export const appearanceSchema = z
  .object({
    background: color.nullable(),
    color: color.nullable(),
    radius: bounded(100),
    border: z
      .object({ color, width: bounded(6) })
      .strict()
      .optional(),
    fontSize: z.number().min(10).max(120).nullable(),
    textAlign: z.enum(["left", "center", "right"]),
    fontFamily: z.enum(["sans", "serif"]).nullable().optional(),
    fontWeight: z.number().int().min(100).max(900).nullable().optional(),
    italic: z.boolean().optional(),
    lineHeight: z.number().min(0.8).max(3).nullable().optional(),
    mobile: textMetricsSchema
      .extend({ textAlign: z.enum(["left", "center", "right"]) })
      .strict()
      .optional(),
  })
  .strict();

export const websiteTextStyleSchema = z
  .object({
    fontFamily: z.enum(["sans", "serif"]).optional(),
    fontWeight: z.number().int().min(100).max(900).optional(),
    italic: z.boolean().optional(),
    color: color.optional(),
    fontSize: z.number().min(10).max(120).optional(),
    lineHeight: z.number().min(0.8).max(3).optional(),
    mobile: textMetricsSchema.optional(),
  })
  .strict();
const inlineStyles = z
  .array(
    z
      .object({
        from: z.number().int().nonnegative(),
        to: z.number().int().positive(),
        style: websiteTextStyleSchema,
      })
      .strict(),
  )
  .max(200)
  .optional();

const base = {
  packageField: z.enum(PACKAGE_FIELDS).optional(),
  id: z.string().regex(ELEMENT_ID),
  label: z.string().max(100),
  anchor: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,79}$/)
    .nullable(),
  layout: layoutSchema,
  appearance: appearanceSchema,
  visibility: z
    .object({ desktop: z.boolean(), mobile: z.boolean() })
    .strict()
    .optional(),
};

const elementSchema: z.ZodType<WebsiteElement> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z
      .object({
        ...base,
        type: z.literal("container"),
        children: z.array(elementSchema).max(WEBSITE_LIMITS.children),
        mobileMenu: z.boolean().optional(),
        packageCollection: z
          .object({
            featuredOnly: z.boolean(),
            excludeCurrent: z.boolean().optional(),
            limit: z.number().int().min(1).max(30),
          })
          .strict()
          .optional(),
        backgroundImage: z
          .object({
            assetId: z.string().uuid(),
            fit: z.enum(["cover", "contain"]),
            position: z.object({ x: bounded(100), y: bounded(100) }).strict(),
            mobile: z
              .object({
                fit: z.enum(["cover", "contain"]),
                position: z
                  .object({ x: bounded(100), y: bounded(100) })
                  .strict(),
              })
              .strict()
              .optional(),
            overlay: z.object({ color, opacity: bounded(100) }).strict(),
          })
          .strict()
          .nullable()
          .optional(),
      })
      .strict(),
    z
      .object({
        ...base,
        type: z.literal("text"),
        text: z.string().max(10000),
        inlineStyles,
        tag: z.enum(["h1", "h2", "h3", "p"]),
      })
      .strict(),
    z
      .object({
        ...base,
        type: z.literal("image"),
        assetId: z.string().uuid().nullable(),
        alt: z.string().max(300),
        href: z.string().max(2048).optional(),
        fit: z.enum(["cover", "contain"]).optional(),
        aspectRatio: z
          .enum(["16:9", "4:3", "1:1", "3:4"])
          .nullable()
          .optional(),
      })
      .strict(),
    z
      .object({
        ...base,
        type: z.literal("button"),
        variant: z.enum(["solid", "outline", "text"]).optional(),
        text: z.string().max(120),
        inlineStyles,
        href: z.string().max(2048),
      })
      .strict(),
  ]),
);

const structuralDocumentSchema: z.ZodType<WebsiteDocument> = z
  .object({
    schemaVersion: z.literal(1),
    name: z.string().max(100),
    stickyHeader: z.boolean().optional(),
    theme: z
      .object({
        background: color,
        color,
        accent: color,
        font: z.enum(["sans", "serif"]),
      })
      .strict(),
    shared: z
      .object({
        header: z.array(elementSchema).max(WEBSITE_LIMITS.children),
        footer: z.array(elementSchema).max(WEBSITE_LIMITS.children),
      })
      .strict()
      .optional(),
    pages: z
      .array(
        z
          .object({
            packageTemplate: z.boolean().optional(),
            id: z.string().regex(/^pg_[a-zA-Z0-9_-]{1,80}$/),
            title: z.string().trim().min(1).max(100),
            path: z
              .string()
              .max(120)
              .regex(
                /^(?:\/|\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*)$/,
              ),
            elements: z.array(elementSchema).max(WEBSITE_LIMITS.children),
          })
          .strict(),
      )
      .min(1)
      .max(WEBSITE_LIMITS.pages),
  })
  .strict()
  .superRefine((doc, context) => {
    const ids = new Set<string>();
    const paths = new Set<string>();
    let count = 0;
    const issue = (message: string) =>
      context.addIssue({ code: z.ZodIssueCode.custom, message });
    if (!doc.pages.some((p) => p.path === "/"))
      issue("El sitio necesita una página de inicio.");
    if (doc.pages.filter((p) => p.packageTemplate).length > 1)
      issue("El sitio admite una plantilla de ficha de paquetes.");
    if (
      doc.pages.some(
        (p) =>
          p.packageTemplate &&
          (!p.path.startsWith("/viajes/") || p.path === "/"),
      )
    )
      issue("La plantilla de paquetes debe estar dentro de /viajes/.");
    const sharedAnchors = new Set<string>();
    const visit = (
      items: WebsiteElement[],
      depth: number,
      anchors: Set<string>,
      insideMenu = false,
      insideCollection = false,
    ) => {
      if (depth > WEBSITE_LIMITS.depth) {
        issue("Hay demasiados niveles de contenedores.");
        return;
      }
      for (const item of items) {
        count++;
        if (item.packageField) {
          const allowed =
            item.type === "image"
              ? ["cover", "gallery1", "gallery2", "gallery3"]
              : item.type === "button"
                ? ["detailLink", "inquiryLink"]
                : item.type === "text"
                  ? PACKAGE_FIELDS.filter(
                      (f) =>
                        ![
                          "cover",
                          "gallery1",
                          "gallery2",
                          "gallery3",
                          "detailLink",
                          "inquiryLink",
                        ].includes(f),
                    )
                  : [];
          if (!allowed.includes(item.packageField))
            issue("Ese dato de paquete no corresponde al tipo de elemento.");
        }
        if (
          item.type === "container" &&
          item.packageCollection &&
          insideCollection
        )
          issue("No se pueden anidar listas de paquetes.");

        if (item.type === "text" || item.type === "button") {
          let end = 0;
          for (const span of item.inlineStyles ?? []) {
            if (
              span.from < end ||
              span.to <= span.from ||
              span.to > item.text.length
            )
              issue("El formato del texto tiene rangos inválidos.");
            end = span.to;
          }
        }
        for (const device of ["desktop", "mobile"] as const) {
          const layout = websiteLayoutForDevice(item.layout, device);
          if (
            layout.minWidth != null &&
            layout.maxWidth != null &&
            layout.minWidth > layout.maxWidth
          )
            issue("El ancho mínimo no puede superar el máximo.");
          if (
            layout.minHeight != null &&
            layout.maxHeight != null &&
            layout.minHeight > layout.maxHeight
          )
            issue("La altura mínima no puede superar la máxima.");
        }
        if (ids.has(item.id))
          issue("Las identidades de páginas y elementos deben ser únicas.");
        ids.add(item.id);
        if (item.anchor) {
          if (anchors.has(item.anchor))
            issue("Hay anclas repetidas en una página.");
          anchors.add(item.anchor);
        }
        if (item.type === "container") {
          if (item.mobileMenu && insideMenu)
            issue("No se pueden anidar menús desplegables.");
          visit(
            item.children,
            depth + 1,
            anchors,
            insideMenu || item.mobileMenu,
            insideCollection || Boolean(item.packageCollection),
          );
        }
      }
    };
    visit(doc.shared?.header ?? [], 1, sharedAnchors);
    visit(doc.shared?.footer ?? [], 1, sharedAnchors);
    for (const page of doc.pages) {
      if (ids.has(page.id))
        issue("Las identidades de páginas y elementos deben ser únicas.");
      ids.add(page.id);
      if (paths.has(page.path)) issue("Hay páginas con la misma dirección.");
      paths.add(page.path);
      if (/^\/(?:api|websites|w|login|_next)(?:\/|$)/.test(page.path))
        issue("Esta dirección está reservada.");
      visit(page.elements, 1, new Set(sharedAnchors));
    }
    if (count > WEBSITE_LIMITS.elements)
      issue("El sitio supera el límite de elementos.");
  });

// Check the raw tree iteratively before recursive Zod parsing, including malformed input.
export const websiteDocumentSchema: z.ZodType<
  WebsiteDocument,
  z.ZodTypeDef,
  unknown
> = z
  .unknown()
  .superRefine((input, context) => {
    if (!input || typeof input !== "object") return;
    const pages =
      "pages" in input && Array.isArray(input.pages) ? input.pages : [];
    const fail = () =>
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "El documento supera los límites de páginas, elementos o profundidad.",
      });
    if (pages.length > WEBSITE_LIMITS.pages) {
      fail();
      return;
    }
    const stack: { item: unknown; depth: number }[] = [];
    for (const page of pages) {
      if (
        page &&
        typeof page === "object" &&
        "elements" in page &&
        Array.isArray(page.elements)
      ) {
        if (page.elements.length > WEBSITE_LIMITS.children) {
          fail();
          return;
        }
        stack.push(
          ...page.elements.map((item: unknown) => ({ item, depth: 1 })),
        );
      }
    }
    if ("shared" in input && input.shared && typeof input.shared === "object") {
      for (const key of ["header", "footer"] as const) {
        const items = (input.shared as Record<string, unknown>)[key];
        if (!Array.isArray(items)) continue;
        if (items.length > WEBSITE_LIMITS.children) {
          fail();
          return;
        }
        stack.push(...items.map((item: unknown) => ({ item, depth: 1 })));
      }
    }
    let count = 0;
    while (stack.length) {
      const { item, depth } = stack.pop()!;
      if (++count > WEBSITE_LIMITS.elements || depth > WEBSITE_LIMITS.depth) {
        fail();
        return;
      }
      if (
        item &&
        typeof item === "object" &&
        "children" in item &&
        Array.isArray(item.children)
      ) {
        if (item.children.length > WEBSITE_LIMITS.children) {
          fail();
          return;
        }
        stack.push(
          ...item.children.map((child) => ({ item: child, depth: depth + 1 })),
        );
      }
    }
  })
  .pipe(structuralDocumentSchema);

export const websiteMutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("save"),
      expectedVersion: z.number().int().nonnegative(),
      document: websiteDocumentSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("publish"),
      expectedVersion: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal("unpublish"),
      expectedVersion: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal("restore"),
      expectedVersion: z.number().int().nonnegative(),
      revisionId: z.string().uuid(),
    })
    .strict(),
]);
export type WebsiteMutation = z.infer<typeof websiteMutationSchema>;

export function visitWebsiteElements(
  document: WebsiteDocument,
  visit: (element: WebsiteElement) => void,
) {
  const walk = (items: WebsiteElement[]) =>
    items.forEach((item) => {
      visit(item);
      if (item.type === "container") walk(item.children);
    });
  walk(document.shared?.header ?? []);
  document.pages.forEach((page) => walk(page.elements));
  walk(document.shared?.footer ?? []);
}

export function websiteAssetIds(document: WebsiteDocument): string[] {
  const ids = new Set<string>();
  visitWebsiteElements(document, (item) => {
    if (item.type === "image" && item.assetId) ids.add(item.assetId);
    if (item.type === "container" && item.backgroundImage)
      ids.add(item.backgroundImage.assetId);
  });
  return [...ids];
}

export function websitePublicationIssues(
  document: WebsiteDocument,
  packagePaths: ReadonlySet<string> = new Set(),
): string[] {
  const issues: string[] = [];
  const checkBindings = (nodes: WebsiteElement[], context: boolean) => {
    for (const node of nodes) {
      if (node.packageField && !context)
        issues.push(
          `${node.label}: usá los datos de paquete dentro de una lista o una ficha.`,
        );
      if (node.type === "container") {
        if (node.packageCollection && !node.children.length)
          issues.push(`${node.label}: agregá contenido para la tarjeta.`);
        checkBindings(
          node.children,
          context || Boolean(node.packageCollection),
        );
      }
    }
  };
  checkBindings(document.shared?.header ?? [], false);
  checkBindings(document.shared?.footer ?? [], false);
  for (const p of document.pages)
    checkBindings(p.elements, Boolean(p.packageTemplate));
  const allAnchorsByPath = new Map<string, Set<string>>();
  for (const page of document.pages) {
    const anchors = new Set<string>();
    visitWebsiteElements({ ...document, pages: [page] }, (item) => {
      if (item.anchor) anchors.add(item.anchor);
    });
    allAnchorsByPath.set(page.path, anchors);
  }
  const devices = ["desktop", "mobile"] as const;
  const localCollectionAnchors = new Map(
    devices.map((device) => [device, new Map<string, Set<string>>()]),
  );
  const repeatedAnchorsByPath = new Map<string, Set<string>>();
  const anchorsByDevice = new Map(
    devices.map((device) => [device, new Map<string, Set<string>>()]),
  );
  for (const device of devices)
    for (const page of document.pages) {
      const anchors = new Set<string>();
      const local = localCollectionAnchors.get(device)!;
      const elements = websitePageElements(document, page.id);
      visitVisibleWebsiteElements(elements, device, (item) => {
        if (item.type !== "container" || !item.packageCollection) return;
        const cardAnchors = new Set<string>();
        visitVisibleWebsiteElements(item.children, device, (child) => {
          if (child.anchor) cardAnchors.add(child.anchor);
        });
        visitVisibleWebsiteElements(item.children, device, (child) =>
          local.set(child.id, cardAnchors),
        );
        repeatedAnchorsByPath.set(
          page.path,
          new Set([
            ...(repeatedAnchorsByPath.get(page.path) ?? []),
            ...cardAnchors,
          ]),
        );
      });
      visitVisibleWebsiteElements(elements, device, (item) => {
        if (item.anchor && !local.has(item.id)) anchors.add(item.anchor);
      });
      anchorsByDevice.get(device)!.set(page.path, anchors);
    }
  if (!document.name.trim()) issues.push("Completá el nombre del sitio.");
  for (const page of document.pages) {
    if (!page.elements.length)
      issues.push(`La página ${page.title} está vacía.`);
    for (const device of devices) {
      const anchorsByPath = anchorsByDevice.get(device)!;
      const anchors = anchorsByPath.get(page.path)!;
      const deviceLabel = device === "desktop" ? "computadora" : "celular";
      visitVisibleWebsiteElements(
        websitePageElements(document, page.id),
        device,
        (item) => {
          if (item.type === "text" && !item.packageField && !item.text.trim())
            issues.push(`${item.label}: completá el texto.`);
          if (
            item.type === "image" &&
            !item.packageField &&
            (!item.assetId || !item.alt.trim())
          )
            issues.push(`${item.label}: elegí una imagen y describila.`);
          const href =
            item.type === "button"
              ? item.href
              : item.type === "image"
                ? item.href || undefined
                : undefined;
          if (href !== undefined && !item.packageField) {
            if (
              (item.type === "button" && !item.text.trim()) ||
              !isSafeWebsiteHref(href)
            )
              issues.push(
                item.type === "image"
                  ? `${item.label}: revisá el enlace de la imagen.`
                  : `${item.label}: completá el texto y el enlace.`,
              );
            else if (
              href.startsWith("#") &&
              !anchors.has(href.slice(1)) &&
              !localCollectionAnchors
                .get(device)!
                .get(item.id)
                ?.has(href.slice(1))
            )
              issues.push(
                !localCollectionAnchors.get(device)!.has(item.id) &&
                  repeatedAnchorsByPath.get(page.path)?.has(href.slice(1))
                  ? `${item.label}: el ancla pertenece a una tarjeta repetida. Enlazá al contenedor de la lista.`
                  : allAnchorsByPath.get(page.path)?.has(href.slice(1))
                    ? `${item.label}: el ancla no está disponible en ${deviceLabel}.`
                    : `${item.label}: el ancla no existe en esta página.`,
              );
            else if (href.startsWith("/")) {
              const targetPath = href.split(/[?#]/)[0];
              const targetAnchors =
                anchorsByPath.get(targetPath) ??
                (packagePaths.has(targetPath) &&
                document.pages.some((p) => p.packageTemplate)
                  ? anchorsByPath.get(
                      document.pages.find((p) => p.packageTemplate)!.path,
                    )
                  : undefined);
              if (
                document.pages.some(
                  (p) => p.path === targetPath && p.packageTemplate,
                )
              )
                issues.push(
                  `${item.label}: enlazá un paquete concreto en lugar de la plantilla.`,
                );
              if (!targetAnchors)
                issues.push(`${item.label}: la página de destino no existe.`);
              else if (
                href.includes("#") &&
                !targetAnchors.has(href.slice(href.indexOf("#") + 1))
              )
                issues.push(
                  allAnchorsByPath
                    .get(targetPath)
                    ?.has(href.slice(href.indexOf("#") + 1))
                    ? `${item.label}: el ancla de destino no está disponible en ${deviceLabel}.`
                    : `${item.label}: el ancla de destino no existe.`,
                );
            }
          }
        },
      );
    }
  }
  return [...new Set(issues)];
}
