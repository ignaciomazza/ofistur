import type {
  WebsiteDocument,
  WebsiteElement,
  WebsitePage,
} from "@/types/websites";
import type { WebPackageView } from "@/types/webPackages";
import {
  packageInquiry,
  packageLabels,
  packagePath,
  packageAvailable,
} from "./content";
export function resolvePackagePage(
  document: WebsiteDocument,
  path: string,
  packages: WebPackageView[],
): { page: WebsitePage; package?: WebPackageView } | null {
  const page = document.pages.find(
    (p) => p.path === path && !p.packageTemplate,
  );
  if (page) return { page };
  const item = packages.find((p) => packagePath(p) === path),
    template = document.pages.find((p) => p.packageTemplate);
  return item && template ? { page: template, package: item } : null;
}
export function bindPackageElement(
  node: WebsiteElement,
  item: WebPackageView | undefined,
  canonicalBase: string,
): WebsiteElement {
  if (!node.packageField || !item) return node;
  const field = node.packageField,
    c = item.content,
    labels = packageLabels(c);
  if (node.type === "image") {
    const assetId =
      field === "cover"
        ? c.coverAssetId
        : (c.galleryAssetIds[Number(field.slice(-1)) - 1] ?? null);
    return {
      ...node,
      assetId,
      alt: field === "cover" ? c.coverAlt : `${c.title} · Imagen de la galería`,
    };
  }
  if (node.type === "button")
    return {
      ...node,
      href:
        field === "detailLink"
          ? packagePath(item)
          : packageInquiry(
              item,
              canonicalBase ? `${canonicalBase}${packagePath(item)}` : "",
            ),
    };
  if (node.type === "text") {
    const values: Record<string, string> = {
      notice: c.demo ? "Ejemplo local · Datos de demostración" : "",
      title: c.title,
      summary: c.summary,
      description: c.description || c.summary,
      servicesOnRequest: labels.onRequest,
      destination: c.destinationOnRequest
        ? "Destino a coordinar"
        : c.destination,
      ...labels,
      conditions: c.conditions,
      itinerary: c.itinerary,
      scope: c.scope,
    };
    return {
      ...node,
      text: ["notice", "itinerary", "conditions", "servicesOnRequest"].includes(
        field,
      )
        ? values[field]
        : values[field] || "Consultá los detalles con el equipo.",
      inlineStyles: undefined,
    };
  }
  return node;
}
export function packageCollectionItems(
  node: Extract<WebsiteElement, { type: "container" }>,
  items: WebPackageView[],
  current?: WebPackageView,
  includeDrafts = false,
) {
  return [...items]
    .filter(
      (p) => !node.packageCollection?.excludeCurrent || p.id !== current?.id,
    )
    .filter(
      (p) =>
        (includeDrafts && p.status === "DRAFT") ||
        ((!p.status || p.status === "PUBLISHED") &&
          packageAvailable(p.content)),
    )
    .filter((p) => !node.packageCollection?.featuredOnly || p.content.featured)
    .sort(
      (a, b) =>
        a.content.order - b.content.order ||
        a.content.title.localeCompare(b.content.title),
    )
    .slice(0, node.packageCollection?.limit ?? 12);
}
/** Runtime copies retain the template styles, without duplicating saved identities or anchors. */
function templateAnchors(nodes: WebsiteElement[]): Set<string> {
  return new Set(
    nodes.flatMap((node) => [
      ...(node.anchor ? [node.anchor] : []),
      ...(node.type === "container" ? [...templateAnchors(node.children)] : []),
    ]),
  );
}
export function repeatPackageElements(
  nodes: WebsiteElement[],
  item: WebPackageView,
) {
  const anchors = templateAnchors(nodes);
  return nodes.map((node) => repeatPackageElement(node, item, anchors));
}
export function repeatPackageElement(
  node: WebsiteElement,
  item: WebPackageView,
  localAnchors?: ReadonlySet<string>,
): WebsiteElement {
  const anchors = localAnchors ?? templateAnchors([node]);
  const copy = {
    ...node,
    id: `${node.id}_${item.id.replace(/-/g, "")}`,
    anchor: node.anchor ? `package-${item.id}-${node.anchor}` : null,
  };
  if (copy.type === "container")
    copy.children = copy.children.map((child) =>
      repeatPackageElement(child, item, anchors),
    );
  if (
    (copy.type === "button" || copy.type === "image") &&
    copy.href?.startsWith("#") &&
    anchors.has(copy.href.slice(1))
  )
    copy.href = `#package-${item.id}-${copy.href.slice(1)}`;
  return copy;
}
