import type {
  WebsiteDocument,
  WebsiteElement,
  WebsiteElementCommand,
  WebsiteRegion,
} from "@/types/websites";
import { findWebsiteElement, websiteElementId } from "./elements";
import { visitWebsiteElements } from "./document";

export type WebsiteElementClipboard = {
  siteId: string;
  pageId: string;
  pagePath: string;
  pageTitle: string;
  region: WebsiteRegion;
  routes: { id: string; path: string }[];
  element: WebsiteElement;
};
export type WebsitePasteTarget = {
  pageId: string;
  region: WebsiteRegion;
  parentId: string | null;
  index?: number;
};

export function copyWebsiteElement(
  siteId: string,
  document: WebsiteDocument,
  pageId: string,
  region: WebsiteRegion,
  elementId: string,
): WebsiteElementClipboard | null {
  const page = document.pages.find((item) => item.id === pageId);
  const element = findWebsiteElement(document, pageId, elementId, region);
  if (!page || !element) return null;
  return {
    siteId,
    pageId,
    pagePath: page.path,
    pageTitle: page.title,
    region,
    routes: document.pages.map(({ id, path }) => ({ id, path })),
    element: structuredClone(element),
  };
}

export function websitePasteTarget(
  elements: WebsiteElement[],
  pageId: string,
  region: WebsiteRegion,
  selectedId: string | null,
  inside = false,
): WebsitePasteTarget {
  const find = (
    items: WebsiteElement[],
    parentId: string | null,
  ): WebsitePasteTarget | null => {
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      if (item.id === selectedId)
        return inside && item.type === "container"
          ? { pageId, region, parentId: item.id }
          : { pageId, region, parentId, index: index + 1 };
      if (item.type === "container") {
        const result = find(item.children, item.id);
        if (result) return result;
      }
    }
    return null;
  };
  return find(elements, null) ?? { pageId, region, parentId: null };
}

export function createWebsitePasteCommand(
  {
    siteId,
    document,
    clipboard,
    target,
  }: {
    siteId: string;
    document: WebsiteDocument;
    clipboard: WebsiteElementClipboard;
    target: WebsitePasteTarget;
  },
  newId: () => string = websiteElementId,
): Extract<WebsiteElementCommand, { type: "element.add" }> & {
  region: WebsiteRegion;
} {
  if (clipboard.siteId !== siteId)
    throw Error("La copia pertenece a otro sitio.");
  const page = document.pages.find((item) => item.id === target.pageId);
  if (!page) throw Error("No encontramos la página de destino.");
  const reserved = new Set<string>();
  visitWebsiteElements(
    target.region === "page" ? { ...document, pages: [page] } : document,
    (item) => {
      if (item.anchor) reserved.add(item.anchor);
    },
  );
  const anchors = new Map<string, string>();
  const copy = structuredClone(clipboard.element);
  const walk = (
    element: WebsiteElement,
    visit: (node: WebsiteElement) => void,
  ) => {
    visit(element);
    if (element.type === "container")
      element.children.forEach((child) => walk(child, visit));
  };
  walk(copy, (node) => {
    node.id = newId();
    if (!node.anchor) return;
    const original = node.anchor;
    let anchor = original;
    let attempt = 0;
    while (reserved.has(anchor)) {
      const suffix = `-copia${attempt ? `-${attempt + 1}` : ""}`;
      anchor = original.slice(0, 80 - suffix.length) + suffix;
      attempt++;
    }
    reserved.add(anchor);
    anchors.set(original, anchor);
    node.anchor = anchor;
  });
  const currentRoute = (path: string) => {
    const previous = clipboard.routes.find((route) => route.path === path);
    return (
      document.pages.find((item) => item.id === previous?.id)?.path ?? path
    );
  };
  walk(copy, (node) => {
    if ((node.type !== "button" && node.type !== "image") || !node.href) return;
    const hashIndex = node.href.indexOf("#");
    const beforeHash =
      hashIndex < 0 ? node.href : node.href.slice(0, hashIndex);
    const hash = hashIndex < 0 ? "" : node.href.slice(hashIndex + 1);
    const queryIndex = beforeHash.indexOf("?");
    const path = queryIndex < 0 ? beforeHash : beforeHash.slice(0, queryIndex);
    const query = queryIndex < 0 ? "" : beforeHash.slice(queryIndex);
    const local = node.href.startsWith("/") && !node.href.startsWith("//");
    const copiedAnchor = anchors.get(hash);
    if (
      copiedAnchor &&
      (node.href.startsWith("#") || (local && path === clipboard.pagePath))
    ) {
      node.href = query
        ? `${page.path}${query}#${copiedAnchor}`
        : `#${copiedAnchor}`;
    } else if (node.href.startsWith("#") && clipboard.region === "page") {
      // An anchor outside the copied section keeps pointing to its source page.
      node.href = `${currentRoute(clipboard.pagePath)}${node.href}`;
    } else if (local) {
      node.href =
        currentRoute(path) + query + (hashIndex >= 0 ? `#${hash}` : "");
    }
  });
  return { type: "element.add", ...target, element: copy };
}
