import { describe, expect, it } from "vitest";
import {
  packageCatalogQuerySchema,
  packagePageNumbers,
  paginatePackageIndex,
  type PackageCatalogIndexEntry,
} from "@/lib/web-packages/catalog";

const index: PackageCatalogIndexEntry[] = Array.from(
  { length: 100 },
  (_, i) => ({
    id: String(i + 1),
    sequence: i + 1,
    title: `Paquete ${String(i + 1).padStart(3, "0")}`,
    destination: "Argentina",
    order: 100 - i,
    status: i % 2 ? "PUBLISHED" : "DRAFT",
  }),
);
describe("package catalog pagination", () => {
  it("walks a stable catalog without missing or repeating entries", () => {
    const ids: string[] = [];
    for (let page = 1; page <= 9; page++) {
      const result = paginatePackageIndex(
        index,
        packageCatalogQuerySchema.parse({ page }),
      );
      expect(result.total).toBe(100);
      expect(result.pages).toBe(9);
      expect(result.ids.length).toBe(page === 9 ? 4 : 12);
      ids.push(...result.ids);
    }
    expect(new Set(ids).size).toBe(100);
    expect(ids[0]).toBe("100");
    expect(ids.at(-1)).toBe("1");
  });
  it("searches the entire catalog without accents, respecting literal punctuation", () => {
    const input = index.map((p) => ({ ...p }));
    input[0].title = "Iguazú especial";
    input[80].destination = "Iguazú · Misiones";
    input[99].title = "Oferta 20%_\\";
    expect(
      paginatePackageIndex(
        input,
        packageCatalogQuerySchema.parse({ search: " IGUAZU " }),
      ).ids,
    ).toEqual(["81", "1"]);
    expect(
      paginatePackageIndex(
        input,
        packageCatalogQuerySchema.parse({ search: "%_\\" }),
      ).ids,
    ).toEqual(["100"]);
  });
  it("keeps Spanish ordering, web order and deterministic ties across pages", () => {
    const input = index
      .slice(0, 5)
      .map((p, i) => ({
        ...p,
        title: ["Ñandú", "África", "Norte", "Brasil", "África"][i],
        order: i === 2 ? 0 : 3,
      }));
    expect(
      paginatePackageIndex(
        input,
        packageCatalogQuerySchema.parse({ sort: "title" }),
      ).ids,
    ).toEqual(["5", "2", "4", "3", "1"]);
    expect(
      paginatePackageIndex(
        input,
        packageCatalogQuerySchema.parse({ sort: "order" }),
      ).ids[0],
    ).toBe("3");
    expect(input[0].title).toBe("Ñandú");
  });
  it("filters before slicing and clamps an empty or shortened result", () => {
    const filtered = paginatePackageIndex(
      index,
      packageCatalogQuerySchema.parse({ filter: "PUBLISHED", page: 900 }),
    );
    expect(filtered).toMatchObject({ page: 5, pages: 5, total: 50 });
    expect(filtered.ids).toEqual(["4", "2"]);
    expect(
      paginatePackageIndex(
        index,
        packageCatalogQuerySchema.parse({ search: "no existe", page: 9 }),
      ),
    ).toMatchObject({ page: 1, pages: 1, total: 0, ids: [] });
  });
  it.each([
    { page: 0 },
    { page: -1 },
    { page: 1.2 },
    { page: 10001 },
    { page: ["1", "2"] },
    { filter: "otro" },
    { sort: "otro" },
    { search: "x".repeat(281) },
    { pageSize: 1000 },
  ])("rejects unsupported input: %j", (input) => {
    expect(packageCatalogQuerySchema.safeParse(input).success).toBe(false);
  });
  it("keeps pagination controls compact while exposing the first and last pages", () => {
    expect(packagePageNumbers(5, 9)).toEqual([1, "gap", 4, 5, 6, "gap", 9]);
    expect(packagePageNumbers(1, 2)).toEqual([1, 2]);
    expect(packagePageNumbers(1, 1)).toEqual([1]);
  });
});
