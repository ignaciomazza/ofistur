import { describe, expect, it, vi } from "vitest";
import {
  loadReceiptSourcePage,
  type ReceiptSourceCursors,
} from "@/utils/receipts/sourcePagination";

describe("combined receipt pagination", () => {
  it("reaches every group receipt beyond 200 after the ordinary source is exhausted", async () => {
    const groupIds = Array.from({ length: 241 }, (_, i) => 241 - i);
    const seen: number[] = [];
    let cursors: ReceiptSourceCursors = { standard: null, groups: null };
    const load = vi.fn(async (source: string, cursor: number | null) => {
      if (source === "standard") return { items: [1], nextCursor: null };
      const remaining = groupIds.filter((id) => cursor === null || id < cursor);
      const items = remaining.slice(0, 24);
      return {
        items,
        nextCursor: remaining.length > 24 ? items[items.length - 1] : null,
      };
    });
    let reset = true;
    do {
      const page = await loadReceiptSourcePage({ reset, cursors, load });
      seen.push(...page.groups.items);
      cursors = {
        standard: page.standard.nextCursor,
        groups: page.groups.nextCursor,
      };
      reset = false;
    } while (cursors.standard !== null || cursors.groups !== null);
    expect(seen).toEqual(groupIds);
    expect(
      load.mock.calls.filter(([source]) => source === "standard"),
    ).toHaveLength(1);
  });
  it("keeps both sources even when their numeric IDs coincide", async () => {
    const page = await loadReceiptSourcePage({
      reset: true,
      cursors: { standard: null, groups: null },
      load: async () => ({ items: [5], nextCursor: null }),
    });
    expect([...page.standard.items, ...page.groups.items]).toEqual([5, 5]);
  });
  it("rejects the whole page when a source fails instead of presenting a partial result", async () => {
    await expect(
      loadReceiptSourcePage({
        reset: true,
        cursors: { standard: null, groups: null },
        load: async (source) => {
          if (source === "groups") throw new Error("Sin acceso a grupales");
          return { items: [1], nextCursor: null };
        },
      }),
    ).rejects.toThrow("Sin acceso a grupales");
  });
  it("rejects a repeated cursor that would duplicate rows or loop an export", async () => {
    await expect(
      loadReceiptSourcePage({
        reset: false,
        cursors: { standard: null, groups: 24 },
        load: async () => ({ items: [24], nextCursor: 24 }),
      }),
    ).rejects.toThrow(/paginación/);
  });
});
