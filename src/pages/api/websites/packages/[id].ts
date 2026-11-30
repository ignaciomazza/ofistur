import type { NextApiRequest, NextApiResponse } from "next";
import { requireWebsiteAuth } from "@/services/websites/auth";
import { websiteApiError } from "@/services/websites/api";
import { readPackage } from "@/services/web-packages/service";
import { z } from "zod";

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
    const id = z.string().uuid().parse(req.query.id);
    return res.status(200).json({ package: await readPackage(auth, id) });
  } catch (error) {
    return websiteApiError(res, error);
  }
}
