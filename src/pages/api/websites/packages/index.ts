import type { NextApiRequest, NextApiResponse } from "next";
import { requireWebsiteAuth } from "@/services/websites/auth";
import {
  requireWebsiteSameOrigin,
  websiteApiError,
} from "@/services/websites/api";
import { listPackages, mutatePackage } from "@/services/web-packages/service";
export const config = { api: { bodyParser: { sizeLimit: "512kb" } } };
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const auth = await requireWebsiteAuth(req);
    if (req.method === "GET")
      return res.status(200).json({ packages: await listPackages(auth) });
    if (req.method === "POST") {
      requireWebsiteSameOrigin(req);
      if (req.query?.response === "item")
        return res
          .status(200)
          .json(await mutatePackage(auth, req.body, "item"));
      return res.status(200).json(await mutatePackage(auth, req.body));
    }
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Método no permitido." });
  } catch (error) {
    return websiteApiError(res, error);
  }
}
