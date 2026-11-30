import type { NextApiRequest, NextApiResponse } from "next";
import { requireWebsiteAuth } from "@/services/websites/auth";
import { readPrivateMedia } from "@/services/websites/media";
import { sendWebsiteMedia } from "@/services/websites/media-response";
import { websiteApiError } from "@/services/websites/api";

export const config = { api: { responseLimit: "8mb" } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).end();
  }
  try {
    const auth = await requireWebsiteAuth(req);
    const assetId =
      typeof req.query.assetId === "string" ? req.query.assetId : "";
    const url = await readPrivateMedia(auth, assetId);
    return sendWebsiteMedia(res, url);
  } catch (error) {
    return websiteApiError(res, error);
  }
}
