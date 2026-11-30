import type { WebPackageView } from "@/types/webPackages";
import {
  packageAvailable,
  packageContentSchema,
  packagePublicationIssues,
  packageToday,
  publicPackageContent,
} from "./content";

export type PublishedPackageRow = {
  id: string;
  slug: string;
  status: string;
  content: unknown;
};

/** One projection for page rendering, publication checks and public media. */
export function publishedPackageViews(
  rows: PublishedPackageRow[],
  today = packageToday(),
): WebPackageView[] {
  return rows
    .flatMap((row): WebPackageView[] => {
      if (row.status !== "PUBLISHED") return [];
      const content = packageContentSchema.safeParse(row.content);
      if (
        !content.success ||
        packagePublicationIssues(content.data, today).length ||
        !packageAvailable(content.data, today)
      )
        return [];
      return [
        {
          id: row.id,
          slug: row.slug,
          status: "PUBLISHED",
          content: publicPackageContent(content.data, today),
        },
      ];
    })
    .sort(
      (a, b) =>
        a.content.order - b.content.order ||
        a.content.title.localeCompare(b.content.title),
    );
}
