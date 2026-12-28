import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { AuthContext } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  packageAssetIds,
  packageContentSchema,
  packageSlugSchema,
  publicPackageContent,
} from "@/lib/web-packages/content";
import {
  websiteAssetIds,
  websiteDocumentSchema,
} from "@/lib/websites/document";
import { requireWebsitePublisher } from "./auth";
import { WebsiteError } from "./errors";
import { isWebsiteAgencyEnabled } from "./pilot";

const duration = 7 * 24 * 60 * 60 * 1000;
const hash = (key: string) => createHash("sha256").update(key).digest("hex");
const validKey = (key: unknown): key is string =>
  typeof key === "string" && /^[A-Za-z0-9_-]{43}$/.test(key);
const packageReference = z.object({
  id: z.string().uuid(),
  slug: packageSlugSchema,
  status: z.enum(["DRAFT", "PUBLISHED"]),
  revision: z.number().int().positive(),
});

const fields = { id: true, expires_at: true } as const;
const summary = (link: { id: string; expires_at: Date }) => ({
  id: link.id,
  expiresAt: link.expires_at.toISOString(),
});
const alreadyActive = () =>
  new WebsiteError(
    409,
    "link-active",
    "Ya existe un enlace activo. Volvé a abrir Compartir para revisarlo.",
  );

function authorize(auth: AuthContext) {
  requireWebsitePublisher(auth);
  if (!isWebsiteAgencyEnabled(auth.id_agency))
    throw new WebsiteError(
      403,
      "forbidden",
      "Mi web no está disponible para esta agencia.",
    );
}

export async function currentPreviewLink(auth: AuthContext) {
  authorize(auth);
  const link = await prisma.websitePreviewLink.findFirst({
    where: {
      website: { id_agency: auth.id_agency },
      expires_at: { gt: new Date() },
    },
    select: fields,
  });
  return link && summary(link);
}

export async function revokePreviewLink(auth: AuthContext, id: string) {
  authorize(auth);
  await prisma.websitePreviewLink.deleteMany({
    where: { id, website: { id_agency: auth.id_agency } },
  });
}

// Pin immutable revision IDs and slugs in a single snapshot. Later saves, new
// packages and unrelated library assets are never picked up by an existing link.
export async function issuePreviewLink(auth: AuthContext, version: number) {
  authorize(auth);
  const key = randomBytes(32).toString("base64url");
  try {
    return await prisma.$transaction(
      async (tx) => {
        const site = await tx.website.findUnique({
          where: { id_agency: auth.id_agency },
          select: {
            id_website: true,
            version: true,
            draftRevision: {
              select: { website_id: true, id_revision: true, document: true },
            },
            packages: {
              where: { status: { in: ["DRAFT", "PUBLISHED"] } },
              select: {
                id_package: true,
                public_id: true,
                slug: true,
                status: true,
                draftRevision: {
                  select: {
                    package_id: true,
                    id_revision: true,
                    content: true,
                  },
                },
              },
            },
          },
        });
        const revision = site?.draftRevision;
        if (
          !site ||
          !revision ||
          revision.website_id !== site.id_website ||
          site.version !== version
        )
          throw new WebsiteError(
            409,
            "changed",
            "El borrador cambió. Actualizá la vista previa antes de compartir.",
          );
        const document = websiteDocumentSchema.parse(revision.document);
        const assets = new Set(websiteAssetIds(document));
        const packages = site.packages.map((p) => {
          const draft = p.draftRevision;
          if (!draft || draft.package_id !== p.id_package)
            throw new WebsiteError(
              409,
              "missing-draft",
              "Revisá los borradores de paquetes.",
            );
          const content = packageContentSchema.parse(draft.content);
          packageAssetIds(content).forEach((id) => assets.add(id));
          return packageReference.parse({
            id: p.public_id,
            slug: p.slug,
            status: p.status,
            revision: draft.id_revision,
          });
        });
        const now = new Date();
        await tx.websitePreviewLink.deleteMany({
          where: { website_id: site.id_website, expires_at: { lte: now } },
        });
        const link = await tx.websitePreviewLink.create({
          data: {
            website_id: site.id_website,
            token_hash: hash(key),
            revision_id: revision.id_revision,
            packages,
            asset_ids: [...assets],
            created_by: auth.id_user,
            expires_at: new Date(now.getTime() + duration),
          },
          select: fields,
        });
        return { link: summary(link), path: `/vista-previa#${key}` };
      },
      { isolationLevel: "RepeatableRead" },
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw alreadyActive();
    throw error;
  }
}

export const previewCookie = "ofistur_website_preview";

// Only the fragment exchange knows the review key initially. It never appears
// in a request URL, in an image URL or in a link to a third-party site.
export async function openPreviewLink(key: string) {
  if (!validKey(key)) return null;
  const row = await prisma.websitePreviewLink.findUnique({
    where: { token_hash: hash(key), expires_at: { gt: new Date() } },
    select: { ...fields, website: { select: { id_agency: true } } },
  });
  if (!row || !isWebsiteAgencyEnabled(row.website.id_agency)) return null;
  return summary(row);
}

function access(id: string, key?: string) {
  if (!validKey(key) || !z.string().uuid().safeParse(id).success) return null;
  return { id, token_hash: hash(key), expires_at: { gt: new Date() } };
}

export async function readSharedPreview(id: string, key?: string) {
  const where = access(id, key);
  if (!where) return null;
  const link = await prisma.websitePreviewLink.findUnique({
    where,
    select: {
      website_id: true,
      revision_id: true,
      packages: true,
      website: { select: { id_agency: true } },
    },
  });
  if (!link || !isWebsiteAgencyEnabled(link.website.id_agency)) return null;
  const refs = packageReference.array().parse(link.packages);
  const [revision, rows] = await Promise.all([
    prisma.websiteRevision.findUnique({
      where: { id_revision: link.revision_id, website_id: link.website_id },
      select: { document: true },
    }),
    prisma.webPackageRevision.findMany({
      where: {
        id_revision: { in: refs.map((p) => p.revision) },
        package: { website_id: link.website_id },
      },
      select: {
        id_revision: true,
        content: true,
        package: { select: { public_id: true } },
      },
    }),
  ]);
  if (!revision) return null;
  const byRevision = new Map(rows.map((p) => [p.id_revision, p]));
  const packages = refs.flatMap(({ revision, ...ref }) => {
    const row = byRevision.get(revision);
    if (!row || row.package.public_id !== ref.id) return [];
    const content = packageContentSchema.parse(row.content);
    return [{ ...ref, content: publicPackageContent(content) }];
  });
  return { document: websiteDocumentSchema.parse(revision.document), packages };
}

export async function sharedPreviewAsset(
  id: string,
  key: string | undefined,
  assetId: string,
) {
  const link = access(id, key);
  if (!link || !z.string().uuid().safeParse(assetId).success) return null;
  const asset = await prisma.webMediaAsset.findUnique({
    where: {
      public_id: assetId,
      status: "READY",
      website: { previewLink: { ...link, asset_ids: { has: assetId } } },
    },
    select: {
      source: true,
      library_key: true,
      storage_key: true,
      id_agency: true,
      website_id: true,
      website: { select: { id_agency: true } },
    },
  });
  if (
    !asset ||
    asset.id_agency !== asset.website.id_agency ||
    !isWebsiteAgencyEnabled(asset.id_agency)
  )
    return null;
  return asset;
}
