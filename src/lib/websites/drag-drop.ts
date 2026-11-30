import type { WebsiteElement, WebsitePage } from "@/types/websites";
import { WEBSITE_LIMITS } from "./document";

export type WebsiteDrop = { parentId: string | null; index: number };
export type WebsiteDragPoint = { x: number; y: number };
export type WebsiteDragRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};
export type WebsiteTreeEntry = {
  element: WebsiteElement;
  parentId: string | null;
  index: number;
  depth: number;
  ancestors: string[];
  height: number;
};
export type WebsiteTree = Map<string, WebsiteTreeEntry>;

export function websiteDragTree(page: WebsitePage): WebsiteTree {
  const tree: WebsiteTree = new Map();
  const walk = (
    elements: WebsiteElement[],
    parentId: string | null,
    ancestors: string[],
  ) => {
    let height = 0;
    elements.forEach((element, index) => {
      const entry = {
        element,
        parentId,
        index,
        depth: ancestors.length + 1,
        ancestors,
        height: 1,
      };
      tree.set(element.id, entry);
      if (element.type === "container")
        entry.height += walk(element.children, element.id, [
          ...ancestors,
          element.id,
        ]);
      height = Math.max(height, entry.height);
    });
    return height;
  };
  walk(page.elements, null, []);
  return tree;
}

export function websiteDropChildren(
  page: WebsitePage,
  tree: WebsiteTree,
  parentId: string | null,
): WebsiteElement[] | null {
  if (parentId === null) return page.elements;
  const parent = tree.get(parentId)?.element;
  return parent?.type === "container" ? parent.children : null;
}

export function websiteDropAvailability(
  page: WebsitePage,
  tree: WebsiteTree,
  sourceId: string,
  drop: WebsiteDrop,
): { valid: boolean; noop: boolean; reason?: string } {
  const source = tree.get(sourceId);
  const parent = drop.parentId === null ? null : tree.get(drop.parentId);
  const children = websiteDropChildren(page, tree, drop.parentId);
  const invalid = (reason: string) => ({ valid: false, noop: false, reason });
  if (
    !source ||
    !children ||
    !Number.isInteger(drop.index) ||
    drop.index < 0 ||
    drop.index > children.length
  )
    return invalid("Elegí una posición dentro del lienzo.");
  if (
    parent &&
    (parent.element.id === sourceId || parent.ancestors.includes(sourceId))
  )
    return invalid(
      "El bloque no puede ir dentro de sí mismo ni de sus elementos.",
    );
  if (
    source.parentId !== drop.parentId &&
    children.length >= WEBSITE_LIMITS.children
  )
    return invalid("Este contenedor alcanzó el límite de elementos.");
  if ((parent?.depth ?? 0) + source.height > WEBSITE_LIMITS.depth)
    return invalid("Ese destino supera el límite de niveles de contenedores.");
  const index =
    drop.index -
    (source.parentId === drop.parentId && source.index < drop.index ? 1 : 0);
  return {
    valid: true,
    noop: source.parentId === drop.parentId && source.index === index,
  };
}

export function websiteDropLayout(
  tree: WebsiteTree,
  parentId: string | null,
  canvasWidth: number,
  device?: "desktop" | "mobile",
) {
  const layout = parentId === null ? null : tree.get(parentId)?.element.layout;
  if (!layout) return { flow: "column" as const, columns: 1 };
  const effective =
    (device ?? (canvasWidth <= 639 ? "mobile" : "desktop")) === "mobile"
      ? layout.mobile
      : layout;
  return {
    flow:
      effective.flow === "grid" && effective.columns === 1
        ? ("column" as const)
        : effective.flow,
    columns: effective.columns,
  };
}

export function websiteInsertionIndex(
  rects: WebsiteDragRect[],
  point: WebsiteDragPoint,
  flow: "column" | "row" | "grid",
  columns = 1,
): number {
  if (!rects.length) return 0;
  if (flow === "column" || (flow === "grid" && columns === 1)) {
    const index = rects.findIndex(
      (rect) => point.y < (rect.top + rect.bottom) / 2,
    );
    return index < 0 ? rects.length : index;
  }
  if (flow === "row") {
    const index = rects.findIndex(
      (rect) => point.x < (rect.left + rect.right) / 2,
    );
    return index < 0 ? rects.length : index;
  }
  const rows: {
    from: number;
    rects: WebsiteDragRect[];
    top: number;
    bottom: number;
  }[] = [];
  for (let from = 0; from < rects.length; from += columns) {
    const row = rects.slice(from, from + columns);
    rows.push({
      from,
      rects: row,
      top: Math.min(...row.map((r) => r.top)),
      bottom: Math.max(...row.map((r) => r.bottom)),
    });
  }
  const row = rows.find(
    (current, index) =>
      index === rows.length - 1 ||
      point.y < (current.bottom + rows[index + 1].top) / 2,
  )!;
  return row.from + websiteInsertionIndex(row.rects, point, "row");
}

export function websiteDropAtPoint({
  page,
  tree,
  hoveredId,
  point,
  rectOf,
  canvasWidth,
  device,
  isVisible = () => true,
}: {
  page: WebsitePage;
  tree: WebsiteTree;
  hoveredId: string | null;
  point: WebsiteDragPoint;
  rectOf: (id: string) => WebsiteDragRect | null;
  canvasWidth: number;
  device?: "desktop" | "mobile";
  isVisible?: (id: string) => boolean;
}): WebsiteDrop | null {
  const hovered = hoveredId ? tree.get(hoveredId) : null;
  if (hovered && !isVisible(hovered.element.id)) return null;
  let parentId: string | null = null;
  if (hovered) {
    const rect = rectOf(hovered.element.id);
    if (!rect) return null;
    const { flow } = websiteDropLayout(
      tree,
      hovered.parentId,
      canvasWidth,
      device,
    );
    const horizontal = flow !== "column";
    const position = horizontal ? point.x : point.y;
    const start = horizontal ? rect.left : rect.top;
    const end = horizontal ? rect.right : rect.bottom;
    const edge = Math.min(20, Math.max(5, (end - start) / 4));
    if (
      hovered.element.type !== "container" ||
      position < start + edge ||
      position > end - edge
    ) {
      return {
        parentId: hovered.parentId,
        index: hovered.index + (position >= (start + end) / 2 ? 1 : 0),
      };
    }
    parentId = hovered.element.id;
  }
  const children = websiteDropChildren(page, tree, parentId);
  if (!children) return null;
  const visibleChildren = children.filter((child) => isVisible(child.id));
  const rects = visibleChildren.map((child) => rectOf(child.id));
  if (rects.some((rect) => !rect)) return null;
  const layout = websiteDropLayout(tree, parentId, canvasWidth, device);
  const visibleIndex = websiteInsertionIndex(
    rects as WebsiteDragRect[],
    point,
    layout.flow,
    layout.columns,
  );
  return {
    parentId,
    index: visibleChildren[visibleIndex]
      ? children.findIndex(
          (child) => child.id === visibleChildren[visibleIndex].id,
        )
      : children.length,
  };
}

export function websiteKeyboardDrop(
  page: WebsitePage,
  tree: WebsiteTree,
  sourceId: string,
  current: WebsiteDrop,
  key: string,
  isVisible?: (id: string) => boolean,
): WebsiteDrop {
  if (isVisible) {
    const filter = (elements: WebsiteElement[]): WebsiteElement[] =>
      elements
        .filter((element) => isVisible(element.id))
        .map((element) =>
          element.type === "container"
            ? { ...element, children: filter(element.children) }
            : element,
        );
    const visiblePage = { ...page, elements: filter(page.elements) };
    const visibleTree = websiteDragTree(visiblePage);
    const children = websiteDropChildren(page, tree, current.parentId);
    if (!children || !visibleTree.has(sourceId)) return current;
    const next = websiteKeyboardDrop(
      visiblePage,
      visibleTree,
      sourceId,
      {
        ...current,
        index: children
          .slice(0, current.index)
          .filter((child) => isVisible(child.id)).length,
      },
      key,
    );
    const target = websiteDropChildren(page, tree, next.parentId);
    if (!target) return current;
    const anchor = target.filter((child) => isVisible(child.id))[next.index];
    return {
      parentId: next.parentId,
      index: anchor
        ? target.findIndex((child) => child.id === anchor.id)
        : target.length,
    };
  }
  const source = tree.get(sourceId);
  const children = websiteDropChildren(page, tree, current.parentId);
  if (!source || !children) return current;
  const siblings = children.filter((child) => child.id !== sourceId);
  const slot =
    current.index -
    (source.parentId === current.parentId && source.index < current.index
      ? 1
      : 0);
  if (key === "ArrowLeft") {
    const parent =
      current.parentId === null ? null : tree.get(current.parentId);
    return parent
      ? { parentId: parent.parentId, index: parent.index + 1 }
      : current;
  }
  if (key === "ArrowRight") {
    const candidates = [siblings[slot], siblings[slot - 1]];
    const container = candidates.find(
      (candidate) =>
        candidate?.type === "container" &&
        candidate.id !== sourceId &&
        !tree.get(candidate.id)?.ancestors.includes(sourceId),
    );
    return container?.type === "container"
      ? { parentId: container.id, index: container.children.length }
      : current;
  }
  const next = Math.max(
    0,
    Math.min(
      siblings.length,
      slot + (key === "ArrowUp" ? -1 : key === "ArrowDown" ? 1 : 0),
    ),
  );
  return {
    parentId: current.parentId,
    index:
      next +
      (source.parentId === current.parentId && next > source.index ? 1 : 0),
  };
}

export function websiteDragScrollDelta(
  position: number,
  start: number,
  end: number,
) {
  const band = Math.min(48, Math.max(0, (end - start) / 3));
  if (!band || position < start || position > end) return 0;
  if (position < start + band)
    return -Math.ceil(14 * (1 - (position - start) / band));
  if (position > end - band)
    return Math.ceil(14 * (1 - (end - position) / band));
  return 0;
}
