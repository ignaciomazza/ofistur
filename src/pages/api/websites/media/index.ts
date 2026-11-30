import type { NextApiRequest, NextApiResponse } from "next";
import { WEBSITE_UPLOAD_LIMITS } from "@/lib/websites/media-uploads";
import { websiteMediaStorage } from "@/services/websites/media-store";
import { requireWebsiteAuth } from "@/services/websites/auth";
import {
  listWebsiteMedia,
  registerWebsiteLibraryImage,
} from "@/services/websites/media";
import {
  requireWebsiteSameOrigin,
  websiteApiError,
} from "@/services/websites/api";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!["GET", "POST"].includes(req.method ?? "")) {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).end();
  }
  try {
    if (req.method === "POST") requireWebsiteSameOrigin(req);
    const auth = await requireWebsiteAuth(req);
    return res.status(req.method === "POST" ? 201 : 200).json({
      upload: {
        enabled: Boolean(websiteMediaStorage()),
        maxBytes: WEBSITE_UPLOAD_LIMITS.maxBytes,
        batch: WEBSITE_UPLOAD_LIMITS.batch,
      },
      media:
        req.method === "GET"
          ? await listWebsiteMedia(auth)
          : await registerWebsiteLibraryImage(auth, req.body),
    });
  } catch (error) {
    return websiteApiError(res, error);
  }
}
