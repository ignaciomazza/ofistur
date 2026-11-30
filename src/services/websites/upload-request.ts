import type { IncomingMessage } from "node:http";
import {
  WEBSITE_UPLOAD_LIMITS,
  WEBSITE_UPLOAD_TYPES,
} from "@/lib/websites/media-uploads";
import { WebsiteError } from "./errors";

export async function readWebsiteImageUpload(req: IncomingMessage) {
  const mimeType = (req.headers["content-type"] ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (
    !WEBSITE_UPLOAD_TYPES.includes(
      mimeType as (typeof WEBSITE_UPLOAD_TYPES)[number],
    )
  )
    throw new WebsiteError(
      422,
      "image-format",
      "Usá una imagen PNG, JPG o WEBP.",
    );
  const length = req.headers["content-length"];
  if (
    length &&
    (!/^\d+$/.test(length) || Number(length) > WEBSITE_UPLOAD_LIMITS.maxBytes)
  )
    throw new WebsiteError(
      413,
      "image-size",
      "Elegí una imagen de hasta 8 MB.",
    );
  const encodedName = req.headers["x-website-file-name"];
  let filename = "Imagen";
  if (typeof encodedName === "string" && encodedName.length <= 2048) {
    try {
      filename = decodeURIComponent(encodedName);
    } catch {
      throw new WebsiteError(
        422,
        "image-name",
        "El nombre del archivo no es válido.",
      );
    }
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += data.length;
    if (size > WEBSITE_UPLOAD_LIMITS.maxBytes)
      throw new WebsiteError(
        413,
        "image-size",
        "Elegí una imagen de hasta 8 MB.",
      );
    chunks.push(data);
  }
  if (req.aborted || !size)
    throw new WebsiteError(
      422,
      "invalid-image",
      "No recibimos una imagen completa. Intentá nuevamente.",
    );
  return { data: Buffer.concat(chunks, size), filename, mimeType };
}
