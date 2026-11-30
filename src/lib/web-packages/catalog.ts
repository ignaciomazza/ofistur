import { z } from "zod";
import { websiteSearchMatches } from "@/lib/websites/search";

export const PACKAGE_CATALOG_PAGE_SIZE = 12;
export const packageCatalogQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    search: z.string().max(280).default(""),
    filter: z
      .enum(["ALL", "DRAFT", "PUBLISHED", "PAUSED", "ARCHIVED"])
      .default("ALL"),
    sort: z.enum(["recent", "title", "order"]).default("recent"),
  })
  .strict();
export type PackageCatalogQuery = z.infer<typeof packageCatalogQuerySchema>;
export type PackageCatalogIndexEntry = {
  id: string;
  sequence: number;
  title: string;
  destination: string;
  order: number;
  status: string;
};

/** Keep the existing Spanish ordering and accent-insensitive search on a small
 * index. Descriptions, images and revision history are never part of this scan. */
export function paginatePackageIndex(
  index: PackageCatalogIndexEntry[],
  query: PackageCatalogQuery,
) {
  const matches = index
    .filter(
      (p) =>
        (query.filter === "ALL" || p.status === query.filter) &&
        websiteSearchMatches(`${p.title} ${p.destination}`, query.search),
    )
    .sort(
      (a, b) =>
        (query.sort === "title"
          ? a.title.localeCompare(b.title, "es")
          : query.sort === "order"
            ? a.order - b.order || a.title.localeCompare(b.title, "es")
            : 0) || b.sequence - a.sequence,
    );
  const pages = Math.max(
    1,
    Math.ceil(matches.length / PACKAGE_CATALOG_PAGE_SIZE),
  );
  const page = Math.min(query.page, pages);
  return {
    ids: matches
      .slice(
        (page - 1) * PACKAGE_CATALOG_PAGE_SIZE,
        page * PACKAGE_CATALOG_PAGE_SIZE,
      )
      .map((p) => p.id),
    total: matches.length,
    page,
    pages,
    pageSize: PACKAGE_CATALOG_PAGE_SIZE,
  };
}

export function packagePageNumbers(
  page: number,
  pages: number,
): (number | "gap")[] {
  const visible = new Set([1, pages, page - 1, page, page + 1]);
  const result: (number | "gap")[] = [];
  for (const value of [...visible]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b)) {
    const previous = result.at(-1);
    if (typeof previous === "number" && value - previous > 1)
      result.push("gap");
    result.push(value);
  }
  return result;
}
