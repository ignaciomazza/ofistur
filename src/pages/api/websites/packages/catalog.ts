import type { NextApiRequest, NextApiResponse } from "next";
import { requireWebsiteAuth } from "@/services/websites/auth";
import { websiteApiError } from "@/services/websites/api";
import { listPackageCatalog } from "@/services/web-packages/catalog";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const auth = await requireWebsiteAuth(req);
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).end();
    }
    return res.status(200).json(await listPackageCatalog(auth, req.query));
  } catch (error) {
    return websiteApiError(res, error);
  }
}
