export const WEBSITE_UPLOAD_LIMITS = {
  maxBytes: 8 * 1024 * 1024,
  maxPixels: 32_000_000,
  maxDimension: 10_000,
  outputDimension: 2400,
  maxFiles: 200,
  maxTotalBytes: 200 * 1024 * 1024,
  batch: 10,
} as const;
export const WEBSITE_UPLOAD_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;
export const WEBSITE_UPLOAD_UNAVAILABLE_MESSAGE =
  "La carga de fotos propias requiere que esta instalación de Ofistur tenga configurado el almacenamiento de imágenes.";

export type WebsiteUploadConfiguration = {
  enabled: boolean;
  maxBytes: number;
  batch: number;
};

export function websiteUploadName(filename: string): string {
  const basename = filename.replace(/\\/g, "/").split("/").pop() ?? "Imagen";
  return (
    basename
      .replace(/\.[^.]+$/, "")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .replace(/[_-]+/g, " ")
      .trim()
      .slice(0, 100) || "Imagen"
  );
}
