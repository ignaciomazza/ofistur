import type { NextApiRequest, NextApiResponse } from "next";
import { readPublicMedia } from "@/services/websites/media";
import { sendWebsiteMedia } from "@/services/websites/media-response";
import { websiteApiError } from "@/services/websites/api";
import {
  WEBSITE_DOMAIN_ROUTE,
  websiteRequestHost,
} from "@/lib/websites/domains";

export const config = { api: { responseLimit: "8mb" } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).end();
  }
  try {
    const websiteId =
      typeof req.query.websiteId === "string" ? req.query.websiteId : "";
    const assetId =
      typeof req.query.assetId === "string" ? req.query.assetId : "";
    const host = websiteRequestHost(req.headers.host);
    if (
      host.kind === "invalid" ||
      (host.kind === "website" && websiteId !== WEBSITE_DOMAIN_ROUTE)
    )
      return res.status(404).end();
    const url = await readPublicMedia(
      host.kind === "website" ? { hostname: host.hostname } : websiteId,
      assetId,
    );
    return sendWebsiteMedia(res, url);
  } catch (error) {
    return websiteApiError(res, error);
  }
}
