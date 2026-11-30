import { describe, expect, it } from "vitest";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import {
  websiteDragTree,
  websiteDropAvailability,
  websiteDropAtPoint,
  websiteDropLayout,
  websiteInsertionIndex,
  websiteKeyboardDrop,
  websiteDragScrollDelta,
  type WebsiteDragRect,
} from "@/lib/websites/drag-drop";
import { executeWebsiteCommand } from "@/lib/websites/commands";
import { websiteHistoryReducer } from "@/lib/websites/history";

const container = (id: string) => {
  const node = createWebsiteElement("container", id);
  if (node.type !== "container") throw new Error("Invalid factory");
  return node;
};
const text = (id: string) => createWebsiteElement("text", id);
const fixture = () => {
  const document = createWebsiteDocument("Agencia de prueba");
  const a = container("el_a");
  const b = container("el_b");
  const nested = container("el_nested");
  nested.children = [text("el_three")];
  a.children = [text("el_one"), text("el_two"), nested];
  document.pages[0].elements = [a, b];
  const page = document.pages[0];
  return { document, page, a, b, nested, tree: websiteDragTree(page) };
};
const rect = (
  left: number,
  top: number,
  width: number,
  height: number,
): WebsiteDragRect => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

describe("website canvas drag destinations", () => {
  it("plans reordering without mutating the document or adding a history entry", () => {
    const { document, page, tree } = fixture();
    const before = structuredClone(document);
    expect(
      websiteDropAvailability(page, tree, "el_one", {
        parentId: "el_a",
        index: 3,
      }),
    ).toEqual({ valid: true, noop: false });
    expect(document).toEqual(before);
    expect(
      websiteDropAvailability(page, tree, "el_one", {
        parentId: "el_a",
        index: 0,
      }),
    ).toEqual({ valid: true, noop: true });
    expect(
      websiteDropAvailability(page, tree, "el_one", {
        parentId: "el_a",
        index: 1,
      }),
    ).toEqual({ valid: true, noop: true });
  });

  it("keeps the same ID and content when moving into another container, with one undo", () => {
    const { document, page } = fixture();
    const result = executeWebsiteCommand(document, {
      type: "element.move",
      pageId: page.id,
      elementId: "el_one",
      parentId: "el_b",
      index: 0,
    });
    expect(result.ok).toBe(true);
    const moved = result.document.pages[0].elements[1];
    expect(moved.type === "container" && moved.children[0]).toMatchObject({
      id: "el_one",
      type: "text",
      text: "Escribí tu texto",
    });
    const history = websiteHistoryReducer(
      { past: [], present: document, future: [] },
      { type: "commit", document: result.document },
    );
    const undone = websiteHistoryReducer(history, { type: "undo" });
    expect(undone.present).toBe(document);
    expect(websiteHistoryReducer(undone, { type: "redo" }).present).toBe(
      result.document,
    );
  });

  it("rejects dropping a container into itself, descendants, leaves or a missing destination", () => {
    const { page, tree } = fixture();
    for (const parentId of ["el_a", "el_nested", "el_three", "el_missing"])
      expect(
        websiteDropAvailability(page, tree, "el_a", { parentId, index: 0 })
          .valid,
      ).toBe(false);
    expect(
      websiteDropAvailability(page, tree, "el_one", {
        parentId: "el_b",
        index: 1,
      }).valid,
    ).toBe(false);
    expect(
      websiteDropAvailability(page, tree, "el_missing", {
        parentId: null,
        index: 0,
      }).valid,
    ).toBe(false);
  });

  it("enforces destination capacity while allowing sorting its existing children", () => {
    const { page, b } = fixture();
    b.children = Array.from({ length: 40 }, (_, index) =>
      text(`el_full_${index}`),
    );
    const tree = websiteDragTree(page);
    expect(
      websiteDropAvailability(page, tree, "el_one", {
        parentId: b.id,
        index: 0,
      }).valid,
    ).toBe(false);
    expect(
      websiteDropAvailability(page, tree, "el_full_0", {
        parentId: b.id,
        index: 40,
      }).valid,
    ).toBe(true);
  });

  it("does not allow extracting a child into an already full page", () => {
    const { page, a } = fixture();
    page.elements = [
      a,
      ...Array.from({ length: 39 }, (_, index) =>
        container(`el_root_${index}`),
      ),
    ];
    expect(
      websiteDropAvailability(page, websiteDragTree(page), "el_one", {
        parentId: null,
        index: 40,
      }).valid,
    ).toBe(false);
  });

  it("accounts for every level of the moved subtree", () => {
    const { page, a, b } = fixture();
    let current = a;
    for (let level = 1; level < 8; level++) {
      const child = container(`el_deep_${level}`);
      current.children = [child];
      current = child;
    }
    const tree = websiteDragTree(page);
    expect(tree.get(a.id)?.height).toBe(8);
    expect(
      websiteDropAvailability(page, tree, a.id, { parentId: b.id, index: 0 })
        .valid,
    ).toBe(false);
    expect(
      websiteDropAvailability(page, tree, "el_deep_1", {
        parentId: b.id,
        index: 0,
      }).valid,
    ).toBe(true);
  });

  it("distinguishes inserting next to a container from dropping inside it", () => {
    const { page, tree } = fixture();
    const rectangles: Record<string, WebsiteDragRect> = {
      el_a: rect(0, 0, 500, 260),
      el_b: rect(0, 300, 500, 160),
    };
    const rectOf = (id: string) => rectangles[id] ?? null;
    const at = (y: number) =>
      websiteDropAtPoint({
        page,
        tree,
        hoveredId: "el_b",
        point: { x: 250, y },
        rectOf,
        canvasWidth: 1000,
      });
    expect(at(301)).toEqual({ parentId: null, index: 1 });
    expect(at(380)).toEqual({ parentId: "el_b", index: 0 });
    expect(at(459)).toEqual({ parentId: null, index: 2 });
  });

  it("sorts a column by its visual gaps, including the page background", () => {
    const rects = [
      rect(0, 20, 100, 30),
      rect(0, 80, 100, 30),
      rect(0, 140, 100, 30),
    ];
    expect(websiteInsertionIndex(rects, { x: 50, y: 15 }, "column")).toBe(0);
    expect(websiteInsertionIndex(rects, { x: 50, y: 60 }, "column")).toBe(1);
    expect(websiteInsertionIndex(rects, { x: 50, y: 200 }, "column")).toBe(3);
    expect(websiteInsertionIndex([], { x: 50, y: 200 }, "column")).toBe(0);
  });

  it("sorts rows horizontally and grids in reading order across multiple lines", () => {
    const row = [rect(0, 0, 100, 50), rect(120, 0, 100, 50)];
    expect(websiteInsertionIndex(row, { x: 80, y: 10 }, "row")).toBe(1);
    const grid = [...row, rect(0, 70, 100, 50), rect(120, 70, 100, 50)];
    expect(websiteInsertionIndex(grid, { x: 150, y: 10 }, "grid", 2)).toBe(1);
    expect(websiteInsertionIndex(grid, { x: 30, y: 90 }, "grid", 2)).toBe(2);
    expect(websiteInsertionIndex(grid, { x: 180, y: 90 }, "grid", 2)).toBe(4);
  });

  it("uses the actual canvas width for the mobile layout", () => {
    const { page, a } = fixture();
    a.layout.flow = "row";
    a.layout.mobile = { flow: "grid", columns: 1 };
    const tree = websiteDragTree(page);
    expect(websiteDropLayout(tree, a.id, 800).flow).toBe("row");
    expect(websiteDropLayout(tree, a.id, 390).flow).toBe("column");
    expect(websiteDropLayout(tree, null, 390).flow).toBe("column");
  });

  it("respects an explicit editor device even when side panels make the desktop canvas narrow", () => {
    const { page, a } = fixture();
    a.layout.flow = "row";
    a.layout.mobile.flow = "column";
    const tree = websiteDragTree(page);
    expect(websiteDropLayout(tree, a.id, 400, "desktop").flow).toBe("row");
    expect(websiteDropLayout(tree, a.id, 900, "mobile").flow).toBe("column");
    const rects: Record<string, WebsiteDragRect> = {
      el_a: rect(0, 0, 400, 200),
      el_one: rect(20, 20, 100, 80),
      el_two: rect(140, 20, 100, 80),
      el_nested: rect(260, 20, 100, 80),
    };
    const input = {
      page,
      tree,
      hoveredId: a.id,
      point: { x: 130, y: 50 },
      rectOf: (id: string) => rects[id] ?? null,
      canvasWidth: 400,
    };
    expect(websiteDropAtPoint({ ...input, device: "desktop" })).toEqual({
      parentId: a.id,
      index: 1,
    });
    expect(websiteDropAtPoint({ ...input, device: "mobile" })).toEqual({
      parentId: a.id,
      index: 0,
    });
  });

  it("reorders, enters and leaves a container with keyboard destinations", () => {
    const { page, tree } = fixture();
    expect(
      websiteKeyboardDrop(
        page,
        tree,
        "el_one",
        { parentId: "el_a", index: 0 },
        "ArrowUp",
      ),
    ).toEqual({ parentId: "el_a", index: 0 });
    const down = websiteKeyboardDrop(
      page,
      tree,
      "el_one",
      { parentId: "el_a", index: 0 },
      "ArrowDown",
    );
    expect(down).toEqual({ parentId: "el_a", index: 2 });
    const inside = websiteKeyboardDrop(
      page,
      tree,
      "el_one",
      down,
      "ArrowRight",
    );
    expect(inside).toEqual({ parentId: "el_nested", index: 1 });
    const outside = websiteKeyboardDrop(
      page,
      tree,
      "el_one",
      inside,
      "ArrowLeft",
    );
    expect(outside).toEqual({ parentId: "el_a", index: 3 });
    expect(websiteDropAvailability(page, tree, "el_one", outside).valid).toBe(
      true,
    );
  });

  it("scrolls only near an edge and increases speed toward the boundary", () => {
    expect(websiteDragScrollDelta(200, 0, 400)).toBe(0);
    expect(websiteDragScrollDelta(-1, 0, 400)).toBe(0);
    expect(websiteDragScrollDelta(401, 0, 400)).toBe(0);
    expect(websiteDragScrollDelta(5, 0, 400)).toBeLessThan(
      websiteDragScrollDelta(30, 0, 400),
    );
    expect(websiteDragScrollDelta(395, 0, 400)).toBeGreaterThan(
      websiteDragScrollDelta(370, 0, 400),
    );
  });
});
