import type { NextApiRequest, NextApiResponse } from "next";
import {
  requireWebsiteSameOrigin,
  websiteApiError,
} from "@/services/websites/api";
import {
  openPreviewLink,
  previewCookie,
} from "@/services/websites/preview-links";

export const config = { api: { bodyParser: { sizeLimit: "1kb" } } };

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
    const key = req.body?.key;
    const link = await openPreviewLink(key);
    if (!link) return res.status(404).end();
    const path = `/vista-previa/${link.id}`;
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    res.setHeader(
      "Set-Cookie",
      `${previewCookie}=${key}; Path=${path}; Expires=${new Date(link.expiresAt).toUTCString()}; HttpOnly; SameSite=Lax${secure}`,
    );
    return res.status(200).json({ path });
  } catch (error) {
    return websiteApiError(res, error);
  }
}
