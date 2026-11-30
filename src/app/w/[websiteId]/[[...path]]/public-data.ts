import "server-only";
import { cache } from "react";
import { readPublishedWebsite } from "@/services/websites/publication";
import {
  WEBSITE_DOMAIN_ROUTE,
  websiteRequestHost,
} from "@/lib/websites/domains";

// Share a snapshot between metadata and page rendering in this request only.
// No data survives into the next request, including missing/withdrawn sites.
export const readPublicWebsiteForRequest = cache(
  async (websiteId: string, middlewareHost: string | null) => {
    if (websiteId === WEBSITE_DOMAIN_ROUTE) {
      if (!middlewareHost || middlewareHost === "1") return null;
      const host = websiteRequestHost(middlewareHost);
      if (host.kind !== "website") return null;
      const site = await readPublishedWebsite({ hostname: host.hostname });
      return site && { ...site, hostname: host.hostname };
    }
    const site = await readPublishedWebsite(websiteId);
    return site && { ...site, hostname: null };
  },
);
