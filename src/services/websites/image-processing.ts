import { createHash } from "node:crypto";
import sharp from "sharp";
import {
  WEBSITE_UPLOAD_LIMITS,
  WEBSITE_UPLOAD_TYPES,
  websiteUploadName,
} from "@/lib/websites/media-uploads";
import { WebsiteError } from "./errors";

export async function prepareWebsiteImage(
  input: Buffer,
  filename: string,
  mimeType: string,
) {
  if (!input.length || input.length > WEBSITE_UPLOAD_LIMITS.maxBytes)
    throw new WebsiteError(
      413,
      "image-size",
      "Elegí una imagen de hasta 8 MB.",
    );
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
  const rasterSignature =
    mimeType === "image/png"
      ? input
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : mimeType === "image/jpeg"
        ? input[0] === 255 && input[1] === 216 && input[2] === 255
        : input.subarray(0, 4).toString("ascii") === "RIFF" &&
          input.subarray(8, 12).toString("ascii") === "WEBP";
  if (!rasterSignature)
    throw new WebsiteError(
      422,
      "image-format",
      "El contenido del archivo no coincide con su formato de imagen.",
    );
  try {
    const pipeline = sharp(input, {
      limitInputPixels: WEBSITE_UPLOAD_LIMITS.maxPixels,
      failOn: "warning",
    });
    const meta = await pipeline.metadata();
    const expected = {
      "image/png": "png",
      "image/jpeg": "jpeg",
      "image/webp": "webp",
    }[mimeType];
    if (!expected || meta.format !== expected || !meta.width || !meta.height)
      throw new WebsiteError(
        422,
        "image-format",
        "El contenido del archivo no coincide con su formato de imagen.",
      );
    if ((meta.pages ?? 1) > 1)
      throw new WebsiteError(
        422,
        "image-animation",
        "Elegí una imagen sin animación.",
      );
    if (
      meta.width > WEBSITE_UPLOAD_LIMITS.maxDimension ||
      meta.height > WEBSITE_UPLOAD_LIMITS.maxDimension ||
      meta.width * meta.height > WEBSITE_UPLOAD_LIMITS.maxPixels
    )
      throw new WebsiteError(
        422,
        "image-dimensions",
        "La imagen es demasiado grande. Reducí sus dimensiones e intentá de nuevo.",
      );
    // Re-encoding removes original metadata and keeps alpha for logos.
    const { data, info } = await pipeline
      .rotate()
      .resize({
        width: WEBSITE_UPLOAD_LIMITS.outputDimension,
        height: WEBSITE_UPLOAD_LIMITS.outputDimension,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 86, alphaQuality: 100, lossless: meta.format === "png" })
      .toBuffer({ resolveWithObject: true });
    if (data.length > WEBSITE_UPLOAD_LIMITS.maxBytes)
      throw new WebsiteError(
        413,
        "image-size",
        "La imagen sigue siendo muy pesada. Reducí su tamaño e intentá de nuevo.",
      );
    return {
      data,
      width: info.width,
      height: info.height,
      mimeType: "image/webp" as const,
      hash: createHash("sha256").update(data).digest("hex"),
      name: websiteUploadName(filename),
    };
  } catch (error) {
    if (error instanceof WebsiteError) throw error;
    throw new WebsiteError(
      422,
      "invalid-image",
      "No pudimos leer esta imagen. Revisá el archivo o elegí otra imagen.",
    );
  }
}
