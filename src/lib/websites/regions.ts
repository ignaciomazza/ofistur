import type {
  WebsiteDocument,
  WebsiteElement,
  WebsiteRegion,
} from "@/types/websites";

export const WEBSITE_REGION_LABELS: Record<WebsiteRegion, string> = {
  header: "Cabecera",
  page: "Página",
  footer: "Pie de página",
};

export function websiteRegionElements(
  document: WebsiteDocument,
  pageId: string,
  region: WebsiteRegion = "page",
): WebsiteElement[] {
  return region === "page"
    ? (document.pages.find((page) => page.id === pageId)?.elements ?? [])
    : (document.shared?.[region] ?? []);
}

export function websitePageElements(
  document: WebsiteDocument,
  pageId: string,
): WebsiteElement[] {
  return [
    ...(document.shared?.header ?? []),
    ...websiteRegionElements(document, pageId),
    ...(document.shared?.footer ?? []),
  ];
}

// Compare content and design, preserving meaningful differences and ignoring only identities.
export function sameWebsiteSection(
  left: WebsiteElement,
  right: WebsiteElement,
): boolean {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key, item]) => key !== "id" && item !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, item]) => [key, canonical(item)]),
      );
    return value;
  };
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}
