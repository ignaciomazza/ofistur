import type { NextApiResponse } from "next";

export function sendWebsiteMedia(
  res: NextApiResponse,
  source: string | { data: Buffer; mimeType: string } | null,
) {
  if (!source) {
    res.status(404).end();
    return;
  }
  if (typeof source === "string") {
    res.redirect(307, source);
    return;
  }
  res.setHeader("Content-Type", source.mimeType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  const extension = source.mimeType === "image/jpeg" ? "jpg" : "webp";
  res.setHeader("Content-Disposition", `inline; filename="imagen.${extension}"`);
  res.setHeader("Content-Length", source.data.length);
  res.status(200).send(source.data);
}
