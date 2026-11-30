import type { NextApiRequest, NextApiResponse } from "next";
import { requireWebsiteAuth } from "@/services/websites/auth";
import {
  createWebsite,
  mutateWebsite,
  readWebsite,
} from "@/services/websites/service";
import {
  requireWebsiteSameOrigin,
  websiteApiError,
} from "@/services/websites/api";

export const config = { api: { bodyParser: { sizeLimit: "1mb" } } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!["GET", "POST", "PATCH"].includes(req.method ?? "")) {
    res.setHeader("Allow", "GET, POST, PATCH");
    return res.status(405).end();
  }
  try {
    if (req.method !== "GET") requireWebsiteSameOrigin(req);
    const auth = await requireWebsiteAuth(req);
    const website =
      req.method === "GET"
        ? await readWebsite(auth)
        : req.method === "POST"
          ? await createWebsite(auth)
          : await mutateWebsite(auth, req.body);
    return res.status(req.method === "POST" ? 201 : 200).json({ website });
  } catch (error) {
    return websiteApiError(res, error);
  }
}
