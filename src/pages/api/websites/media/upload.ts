import type { NextApiRequest, NextApiResponse } from "next";
import { requireWebsiteAuth } from "@/services/websites/auth";
import {
  requireWebsiteSameOrigin,
  websiteApiError,
} from "@/services/websites/api";
import { uploadWebsiteMedia } from "@/services/websites/media";
import { readWebsiteImageUpload } from "@/services/websites/upload-request";

export const config = { api: { bodyParser: false } };
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  try {
    requireWebsiteSameOrigin(req);
    const auth = await requireWebsiteAuth(req);
    const image = await readWebsiteImageUpload(req);
    return res
      .status(201)
      .json(
        await uploadWebsiteMedia(
          auth,
          image.data,
          image.filename,
          image.mimeType,
        ),
      );
  } catch (error) {
    return websiteApiError(res, error);
  }
}
