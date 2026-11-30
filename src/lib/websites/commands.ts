import type {
  WebsiteCommand,
  WebsiteDocument,
  WebsiteElement,
  WebsiteElementCommand,
} from "@/types/websites";
import { visitWebsiteElements, websiteDocumentSchema } from "./document";
import { sameWebsiteSection, websiteRegionElements } from "./regions";

export function isWebsiteElementCommand(
  command: WebsiteCommand,
): command is WebsiteElementCommand & {
  region?: import("@/types/websites").WebsiteRegion;
} {
  return command.type.startsWith("element.") || command.type === "text.update";
}

export type WebsiteCommandResult =
  | {
      ok: true;
      document: WebsiteDocument;
      selectedId?: string;
      removedCopies?: number;
    }
  | { ok: false; document: WebsiteDocument; error: string };

export function executeWebsiteCommand(
  document: WebsiteDocument,
  command: WebsiteCommand,
): WebsiteCommandResult {
  const next: WebsiteDocument = structuredClone(document);
  const reject = (error: string): WebsiteCommandResult => ({
    ok: false,
    document,
    error,
  });
  const findList = (
    items: WebsiteElement[],
    id: string,
  ): { list: WebsiteElement[]; index: number } | null => {
    const index = items.findIndex((item) => item.id === id);
    if (index >= 0) return { list: items, index };
    for (const item of items) {
      if (item.type === "container") {
        const found = findList(item.children, id);
        if (found) return found;
      }
    }
    return null;
  };
  let selectedId: string | undefined;
  let removedCopies = 0;
  if (command.type === "document.settings") {
    next.name = command.name;
    next.theme = structuredClone(command.theme);
    if (command.stickyHeader !== undefined)
      next.stickyHeader = command.stickyHeader;
  } else if (command.type === "page.add")
    next.pages.push(structuredClone(command.page));
  else if (command.type === "page.update") {
    const page = next.pages.find((p) => p.id === command.pageId);
    if (!page) return reject("No encontramos la página.");
    if (page.path === "/" && command.path !== "/")
      return reject("La página de inicio debe conservar su dirección.");
    const oldPath = page.path;
    page.title = command.title;
    page.path = command.path;
    // Keep internal navigation working when an existing page changes address.
    visitWebsiteElements(next, (element) => {
      if (
        (element.type !== "button" && element.type !== "image") ||
        !element.href
      )
        return;
      const path = element.href.split(/[?#]/)[0];
      if (path === oldPath)
        element.href = command.path + element.href.slice(oldPath.length);
    });
  } else if (command.type === "page.remove") {
    const page = next.pages.find((p) => p.id === command.pageId);
    if (!page) return reject("No encontramos la página.");
    if (page.path === "/")
      return reject("La página de inicio debe conservarse.");
    next.pages = next.pages.filter((p) => p.id !== command.pageId);
  } else if (command.type === "shared.promote") {
    const page = next.pages.find((p) => p.id === command.pageId);
    if (!page) return reject("No encontramos la página.");
    if (next.shared?.[command.region].length)
      return reject(
        "Esta parte compartida ya existe. Editala desde la estructura.",
      );
    const index = page.elements.findIndex(
      (node) => node.id === command.elementId,
    );
    const source = page.elements[index];
    if (!source || source.type !== "container")
      return reject("Elegí un contenedor de la página completa.");
    page.elements.splice(index, 1);
    for (const other of next.pages) {
      if (other.id === page.id || !other.elements.length) continue;
      const boundary =
        command.region === "header" ? 0 : other.elements.length - 1;
      if (sameWebsiteSection(source, other.elements[boundary])) {
        other.elements.splice(boundary, 1);
        removedCopies++;
      }
    }
    next.shared ??= { header: [], footer: [] };
    next.shared[command.region] = [source];
    selectedId = source.id;
  } else {
    const page = next.pages.find((p) => p.id === command.pageId);
    if (!page) return reject("No encontramos la página.");
    if (command.region && command.region !== "page")
      next.shared ??= { header: [], footer: [] };
    const elements = websiteRegionElements(next, page.id, command.region);
    const parentList = (id: string | null) => {
      if (id === null) return elements;
      const parent = findList(elements, id);
      const node = parent?.list[parent.index];
      return node?.type === "container" ? node.children : null;
    };
    if (command.type === "element.add") {
      const target = parentList(command.parentId);
      if (!target) return reject("Elegí un contenedor válido.");
      const index = command.index ?? target.length;
      if (!Number.isInteger(index) || index < 0 || index > target.length)
        return reject("La posición no es válida.");
      target.splice(index, 0, structuredClone(command.element));
      selectedId = command.element.id;
    } else {
      const found = findList(
        elements,
        command.type === "element.update"
          ? command.element.id
          : command.elementId,
      );
      if (!found) return reject("No encontramos el elemento.");
      const original = found.list[found.index];
      if (command.type === "element.remove") found.list.splice(found.index, 1);
      if (command.type === "text.update") {
        if (original.type !== "text" && original.type !== "button")
          return reject("Este elemento no contiene texto editable.");
        found.list[found.index] = {
          ...original,
          text: command.text,
          inlineStyles: command.inlineStyles,
        };
        selectedId = original.id;
      }
      if (command.type === "element.update") {
        if (command.element.type !== original.type)
          return reject("El tipo de elemento no se puede cambiar.");
        // Structural operations have their own commands; an inspector cannot replace a subtree.
        found.list[found.index] =
          original.type === "container"
            ? {
                ...command.element,
                type: "container",
                children: original.children,
              }
            : structuredClone(command.element);
        selectedId = original.id;
      }
      if (command.type === "element.duplicate") {
        const copy = structuredClone(original);
        const remap = (item: WebsiteElement) => {
          const id = command.newIds[item.id];
          if (!id) throw new Error("Faltan identidades para duplicar.");
          item.id = id;
          item.anchor = null;
          if (item.type === "container") item.children.forEach(remap);
        };
        try {
          remap(copy);
        } catch {
          return reject("Faltan identidades para duplicar.");
        }
        found.list.splice(found.index + 1, 0, copy);
        selectedId = copy.id;
      }
      if (command.type === "element.move") {
        const target = parentList(command.parentId);
        if (
          !target ||
          !Number.isInteger(command.index) ||
          command.index < 0 ||
          command.index > target.length
        )
          return reject("La posición no es válida.");
        const descendant = (node: WebsiteElement): boolean =>
          node.id === command.parentId ||
          (node.type === "container" && node.children.some(descendant));
        if (descendant(original))
          return reject("Un contenedor no puede moverse dentro de sí mismo.");
        const index =
          command.index -
          (target === found.list && found.index < command.index ? 1 : 0);
        found.list.splice(found.index, 1);
        target.splice(index, 0, original);
        selectedId = original.id;
      }
    }
  }
  const parsed = websiteDocumentSchema.safeParse(next);
  if (!parsed.success)
    return reject(parsed.error.issues[0]?.message ?? "El cambio no es válido.");
  return { ok: true, document: parsed.data, selectedId, removedCopies };
}
