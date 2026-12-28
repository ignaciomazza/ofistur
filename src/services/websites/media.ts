import { z } from "zod";
import path from "node:path";
import { readFile } from "node:fs/promises";
import type { WebMediaAsset } from "@prisma/client";
import {
  WEBSITE_UPLOAD_LIMITS,
  WEBSITE_UPLOAD_UNAVAILABLE_MESSAGE,
} from "@/lib/websites/media-uploads";
import { websiteMediaStorage } from "./media-store";
import { prepareWebsiteImage } from "./image-processing";
import prisma from "@/lib/prisma";
import type { AuthContext } from "@/lib/auth";
import { getWebsiteLibraryImage } from "@/lib/websites/media-library";
import { canEditWebsite } from "./auth";
import { WebsiteError } from "./errors";
import {
  readPublishedMediaAsset,
  type PublishedMediaAsset,
  type PublishedWebsiteLookup,
} from "./publication";

const mediaSummary = (asset: WebMediaAsset) => ({
  id: asset.public_id,
  name: asset.name,
  previewUrl: `/api/websites/media/${asset.public_id}`,
  source: asset.source as "LIBRARY" | "LOCAL_UPLOAD",
  ...(asset.source === "LIBRARY" && asset.library_key
    ? { libraryKey: asset.library_key }
    : {}),
  sizeBytes: asset.size_bytes,
  mimeType: asset.mime_type,
});

function assertMediaPermission(auth: AuthContext) {
  if (!canEditWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para administrar imágenes.",
    );
}

export async function listWebsiteMedia(auth: AuthContext) {
  assertMediaPermission(auth);
  const assets = await prisma.webMediaAsset.findMany({
    where: {
      id_agency: auth.id_agency,
      status: "READY",
      website: { id_agency: auth.id_agency },
    },
    orderBy: { created_at: "desc" },
  });
  return assets.map(mediaSummary);
}

export async function registerWebsiteLibraryImage(
  auth: AuthContext,
  body: unknown,
) {
  if (!canEditWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para agregar imágenes.",
    );
  const input = z
    .object({ libraryKey: z.string().max(30) })
    .strict()
    .parse(body);
  const image = getWebsiteLibraryImage(input.libraryKey);
  if (!image)
    throw new WebsiteError(
      422,
      "invalid-media",
      "Elegí una imagen de la biblioteca.",
    );
  const site = await prisma.website.findUnique({
    where: { id_agency: auth.id_agency },
  });
  if (!site) throw new WebsiteError(404, "not-found", "Primero creá tu sitio.");
  const asset = await prisma.webMediaAsset.upsert({
    where: {
      website_id_library_key: {
        website_id: site.id_website,
        library_key: image.key,
      },
    },
    create: {
      id_agency: auth.id_agency,
      website_id: site.id_website,
      source: "LIBRARY",
      library_key: image.key,
      name: image.name,
      mime_type: "image/jpeg",
      size_bytes: 0,
      status: "READY",
    },
    update: {},
  });
  return mediaSummary(asset);
}

export async function readPrivateMedia(auth: AuthContext, assetId: string) {
  assertMediaPermission(auth);
  const asset = await prisma.webMediaAsset.findFirst({
    where: {
      public_id: assetId,
      id_agency: auth.id_agency,
      status: "READY",
      website: { id_agency: auth.id_agency },
    },
  });
  return resolveWebsiteMedia(asset);
}

export async function readPublicMedia(lookup: PublishedWebsiteLookup, assetId: string) {
  const asset = await readPublishedMediaAsset(lookup, assetId);
  const source = await resolveWebsiteMedia(asset);
  if (typeof lookup === "string" || typeof source !== "string") return source;
  // Only the fixed library path returned above is eligible. Keep this response
  // on the verified host and under the same published-media authorization.
  const data = await readFile(path.join(process.cwd(), "public", source));
  return { data, mimeType: "image/jpeg" as const };
}

export async function resolveWebsiteMedia(asset: PublishedMediaAsset | null) {
  if (asset?.source === "LIBRARY" && asset.library_key)
    return getWebsiteLibraryImage(asset.library_key)?.path ?? null;
  if (asset?.source !== "LOCAL_UPLOAD" || !asset.storage_key) return null;
  const storage = websiteMediaStorage();
  if (!storage) return null;
  const prefix = `${storage.prefix}/${asset.id_agency}/${asset.website_id}/`;
  if (
    !asset.storage_key.startsWith(prefix) ||
    !/^[a-f0-9]{64}\.webp$/.test(asset.storage_key.slice(prefix.length))
  )
    return null;
  const data = await storage.open().read(asset.storage_key);
  return data ? { data, mimeType: "image/webp" as const } : null;
}

export async function uploadWebsiteMedia(
  auth: AuthContext,
  input: Buffer,
  filename: string,
  mimeType: string,
) {
  assertMediaPermission(auth);
  const storage = websiteMediaStorage();
  if (!storage)
    throw new WebsiteError(
      503,
      "media-uploads-disabled",
      WEBSITE_UPLOAD_UNAVAILABLE_MESSAGE,
    );
  const site = await prisma.website.findUnique({
    where: { id_agency: auth.id_agency },
  });
  if (!site) throw new WebsiteError(404, "not-found", "Primero creá tu sitio.");
  const image = await prepareWebsiteImage(input, filename, mimeType);
  const key = `${storage.prefix}/${auth.id_agency}/${site.id_website}/${image.hash}.webp`;
  return prisma.$transaction(
    async (tx) => {
      // Serialize duplicate detection and quota checks per site, without changing its revision.
      const locked = await tx.$queryRaw<
        { id_website: number }[]
      >`SELECT id_website FROM "Website" WHERE id_website = ${site.id_website} AND id_agency = ${auth.id_agency} FOR UPDATE`;
      if (!locked.length)
        throw new WebsiteError(404, "not-found", "No encontramos el sitio.");
      const existing = await tx.webMediaAsset.findFirst({
        where: {
          website_id: site.id_website,
          id_agency: auth.id_agency,
          storage_key: key,
          source: "LOCAL_UPLOAD",
          status: "READY",
        },
      });
      if (existing) {
        await storage.open().write(key, image.data);
        return { media: mediaSummary(existing), reused: true };
      }
      const usage = await tx.webMediaAsset.aggregate({
        where: {
          website_id: site.id_website,
          id_agency: auth.id_agency,
          source: "LOCAL_UPLOAD",
          status: "READY",
        },
        _count: true,
        _sum: { size_bytes: true },
      });
      if (
        usage._count >= WEBSITE_UPLOAD_LIMITS.maxFiles ||
        (usage._sum.size_bytes ?? 0) + image.data.length >
          WEBSITE_UPLOAD_LIMITS.maxTotalBytes
      )
        throw new WebsiteError(
          422,
          "media-quota",
          "La biblioteca llegó a su límite de imágenes o espacio.",
        );
      // The row stays invisible until the write succeeds and the transaction commits.
      // If the write or commit is ambiguous, a retry uses the same content key.
      const asset = await tx.webMediaAsset.create({
        data: {
          id_agency: auth.id_agency,
          website_id: site.id_website,
          source: "LOCAL_UPLOAD",
          storage_key: key,
          name: image.name,
          mime_type: image.mimeType,
          size_bytes: image.data.length,
          status: "READY",
        },
      });
      await storage.open().write(key, image.data);
      return { media: mediaSummary(asset), reused: false };
    },
    { timeout: 15000, isolationLevel: "ReadCommitted" },
  );
}
