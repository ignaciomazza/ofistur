import type { NextApiRequest, NextApiResponse } from "next";
import { requireWebsiteAuth } from "@/services/websites/auth";
import { websiteApiError } from "@/services/websites/api";
import { readPackageSiteContext } from "@/services/web-packages/catalog";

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
    return res
      .status(200)
      .json({ website: await readPackageSiteContext(auth) });
  } catch (error) {
    return websiteApiError(res, error);
  }
}
