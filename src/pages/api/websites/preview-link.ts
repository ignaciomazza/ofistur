import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import {
  requireWebsiteSameOrigin,
  websiteApiError,
} from "@/services/websites/api";
import { requireWebsiteAuth } from "@/services/websites/auth";
import {
  copyPreviewLink,
  currentPreviewLink,
  issuePreviewLink,
  removePreviewExpiry,
  revokePreviewLink,
} from "@/services/websites/preview-links";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method ?? "")) {
      res.setHeader("Allow", "GET, POST, PATCH, DELETE");
      return void res.status(405).end();
    }
    if (req.method !== "GET") requireWebsiteSameOrigin(req);
    const auth = await requireWebsiteAuth(req);
    if (req.method === "POST") {
      if (req.body?.action === "copy") {
        const { id } = z
          .object({ action: z.literal("copy"), id: z.string().uuid() })
          .strict()
          .parse(req.body);
        return res.status(200).json(await copyPreviewLink(auth, id));
      }
      const { version } = z
        .object({ version: z.number().int().positive() })
        .strict()
        .parse(req.body);
      return res.status(201).json(await issuePreviewLink(auth, version));
    }
    if (req.method === "PATCH") {
      const { id } = z
        .object({ id: z.string().uuid(), expiresAt: z.null() })
        .strict()
        .parse(req.body);
      await removePreviewExpiry(auth, id);
    }
    if (req.method === "DELETE") {
      const { id } = z
        .object({ id: z.string().uuid() })
        .strict()
        .parse(req.body);
      await revokePreviewLink(auth, id);
    }
    return res.status(200).json({ link: await currentPreviewLink(auth) });
  } catch (error) {
    return websiteApiError(res, error);
  }
}
