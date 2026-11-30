import type { NextApiRequest, NextApiResponse } from "next";
import { requireWebsiteAuth } from "@/services/websites/auth";
import {
  requireWebsiteSameOrigin,
  websiteApiError,
} from "@/services/websites/api";
import {
  readWebsiteDomain,
  removeWebsiteDomain,
  saveWebsiteDomain,
  verifyWebsiteDomain,
} from "@/services/websites/domains";

export const config = { api: { bodyParser: { sizeLimit: "4kb" } } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const auth = await requireWebsiteAuth(req);
    if (req.method !== "GET") requireWebsiteSameOrigin(req);
    switch (req.method) {
      case "GET":
        return res.json(await readWebsiteDomain(auth));
      case "PUT":
        return res.json(await saveWebsiteDomain(auth, req.body));
      case "POST":
        return res.json(await verifyWebsiteDomain(auth));
      case "DELETE":
        return res.json(await removeWebsiteDomain(auth));
      default:
        res.setHeader("Allow", "GET, PUT, POST, DELETE");
        return res.status(405).end();
    }
  } catch (error) {
    return websiteApiError(res, error);
  }
}
