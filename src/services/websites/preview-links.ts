import { createHash, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { CompactEncrypt, compactDecrypt } from "jose";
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
import { isWebsiteAgencyEnabled, resolveWebsitePilot } from "./pilot";
import type { PublishedMediaAsset } from "./publication";

const duration = 7 * 24 * 60 * 60 * 1000;
const hash = (key: string) => createHash("sha256").update(key).digest("hex");
const validKey = (key: unknown): key is string =>
  typeof key === "string" && /^[A-Za-z0-9_-]{43}$/.test(key);
const previewPath = (key: string) => `/vista-previa#${key}`;

// Use a separate encryption key per agency and link. The stored digest is
// still the only credential check for guest access.
function copyKey(agencyId: number, id: string) {
  const secret = process.env.WEBSITE_PREVIEW_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("Falta configurar el secreto de vista previa.");
  return new Uint8Array(
    hkdfSync(
      "sha256",
      secret,
      id,
      `ofistur:website-preview:v1:${agencyId}`,
      32,
    ),
  );
}

function encryptCopy(key: string, agencyId: number, id: string) {
  return new CompactEncrypt(new TextEncoder().encode(key))
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .encrypt(copyKey(agencyId, id));
}

async function readCopy(
  agencyId: number,
  link: { id: string; token_encrypted: string | null; token_hash: string },
) {
  if (!link.token_encrypted) return null;
  try {
    const { plaintext } = await compactDecrypt(
      link.token_encrypted,
      copyKey(agencyId, link.id),
      {
        keyManagementAlgorithms: ["dir"],
        contentEncryptionAlgorithms: ["A256GCM"],
      },
    );
    const key = new TextDecoder().decode(plaintext);
    return validKey(key) && hash(key) === link.token_hash ? key : null;
  } catch {
    return null;
  }
}

const packageReference = z.object({
  id: z.string().uuid(),
  slug: packageSlugSchema,
  status: z.enum(["DRAFT", "PUBLISHED"]),
  revision: z.number().int().positive(),
});

const fields = { id: true, expires_at: true } as const;
const activeLink = () => ({
  OR: [{ expires_at: null }, { expires_at: { gt: new Date() } }],
});
const summary = (link: { id: string; expires_at: Date | null }) => ({
  id: link.id,
  expiresAt: link.expires_at?.toISOString() ?? null,
});
const alreadyActive = () =>
  new WebsiteError(
    409,
    "link-active",
    "Ya existe un enlace activo. Volvé a abrir Compartir para revisarlo.",
  );
const inactiveLink = () =>
  new WebsiteError(
    409,
    "link-inactive",
    "Ese enlace ya no está activo. Volvé a abrir Compartir para revisarlo.",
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
      ...activeLink(),
    },
    select: fields,
  });
  return link && summary(link);
}

export async function copyPreviewLink(auth: AuthContext, id: string) {
  authorize(auth);
  const link = await prisma.websitePreviewLink.findFirst({
    where: { id, website: { id_agency: auth.id_agency }, ...activeLink() },
    select: { id: true, token_hash: true, token_encrypted: true },
  });
  if (!link) throw inactiveLink();
  const key = await readCopy(auth.id_agency, link);
  if (!key)
    throw new WebsiteError(
      409,
      "link-copy-unavailable",
      "Abrí el enlace original completo una vez y volvé a intentar copiarlo.",
    );
  return { path: previewPath(key) };
}

export async function removePreviewExpiry(auth: AuthContext, id: string) {
  authorize(auth);
  // Match the exact link shown in the dialog. A stale tab must never extend
  // an expired link or modify a replacement issued by another publisher.
  const { count } = await prisma.websitePreviewLink.updateMany({
    where: { id, website: { id_agency: auth.id_agency }, ...activeLink() },
    data: { expires_at: null },
  });
  if (!count) throw inactiveLink();
}

export async function revokePreviewLink(auth: AuthContext, id: string) {
  authorize(auth);
  await prisma.websitePreviewLink.deleteMany({
    where: { id, website: { id_agency: auth.id_agency } },
  });
}

// Keep the original references as a record of what was shared at creation.
// They never grant access to a previous revision or a removed image.
export async function issuePreviewLink(auth: AuthContext, version: number) {
  authorize(auth);
  const key = randomBytes(32).toString("base64url");
  const id = randomUUID();
  const encrypted = await encryptCopy(key, auth.id_agency, id);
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
            id,
            website_id: site.id_website,
            token_hash: hash(key),
            token_encrypted: encrypted,
            revision_id: revision.id_revision,
            packages,
            asset_ids: [...assets],
            created_by: auth.id_user,
            expires_at: new Date(now.getTime() + duration),
          },
          select: fields,
        });
        return { link: summary(link), path: previewPath(key) };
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

// The fragment is exchanged in a POST body. It never appears in an HTTP
// request URL, in an image URL or in a link to a third-party site.
export async function openPreviewLink(key: string) {
  if (!validKey(key)) return null;
  const row = await prisma.websitePreviewLink.findUnique({
    where: { token_hash: hash(key), ...activeLink() },
    select: {
      ...fields,
      token_hash: true,
      token_encrypted: true,
      website: { select: { id_agency: true } },
    },
  });
  if (!row || !isWebsiteAgencyEnabled(row.website.id_agency)) return null;
  // An original, verified link can restore its encrypted copy after migration
  // or secret rotation. Never replace a newer copy or revive a revoked link.
  const agencyId = row.website.id_agency;
  if (!(await readCopy(agencyId, row))) {
    try {
      await prisma.websitePreviewLink.updateMany({
        where: {
          id: row.id,
          token_hash: row.token_hash,
          token_encrypted: row.token_encrypted,
          website: { id_agency: agencyId },
          ...activeLink(),
        },
        data: { token_encrypted: await encryptCopy(key, agencyId, row.id) },
      });
    } catch {
      // A failed copy repair must not interrupt a valid guest session.
      console.error("[websites] No se pudo guardar la copia de vista previa.");
    }
  }
  return summary(row);
}

// Resolve the link and current draft in the same database snapshot for both
// pages and images. The guest never supplies a site ID or a revision number.
function previewSource(id: string, key?: string) {
  if (!validKey(key) || !z.string().uuid().safeParse(id).success) return null;
  const pilot = resolveWebsitePilot();
  if (pilot.kind === "closed") return null;
  const agency =
    pilot.kind === "agency"
      ? Prisma.sql`AND w.id_agency = ${pilot.agencyId}`
      : Prisma.empty;
  return Prisma.sql`
    FROM "WebsitePreviewLink" l
    JOIN "Website" w ON w.id_website = l.website_id
    JOIN "WebsiteRevision" r
      ON r.id_revision = w.draft_revision_id AND r.website_id = w.id_website
    WHERE l.id = ${id} AND l.token_hash = ${hash(key)}
      AND (l.expires_at IS NULL OR l.expires_at > ${new Date()})
      ${agency}`;
}

const draftPackages = Prisma.sql`
  FROM "WebPackage" p
  JOIN "WebPackageRevision" pr
    ON pr.id_revision = p.draft_revision_id AND pr.package_id = p.id_package
  WHERE p.website_id = w.id_website AND p.status IN ('DRAFT', 'PUBLISHED')`;

const guestPackage = packageReference.omit({ revision: true }).extend({
  content: packageContentSchema,
});

export async function readSharedPreview(id: string, key?: string) {
  const source = previewSource(id, key);
  if (!source) return null;
  const [row] = await prisma.$queryRaw<
    { document: unknown; packages: unknown[] }[]
  >(Prisma.sql`
    SELECT r.document, COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.public_id, 'slug', p.slug, 'status', p.status, 'content', pr.content
      ) ORDER BY p.id_package)
      ${draftPackages}
    ), '[]'::jsonb) AS packages
    ${source}
  `);
  if (!row) return null;
  const document = websiteDocumentSchema.safeParse(row.document);
  if (!document.success) return null;
  const packages = row.packages.flatMap((item) => {
    const parsed = guestPackage.safeParse(item);
    if (!parsed.success) return [];
    return [
      { ...parsed.data, content: publicPackageContent(parsed.data.content) },
    ];
  });
  return { document: document.data, packages };
}

export async function sharedPreviewAsset(
  id: string,
  key: string | undefined,
  assetId: string,
) {
  const source = previewSource(id, key);
  if (!source || !z.string().uuid().safeParse(assetId).success) return null;

  // Check only the current references to this image. The media library and
  // previous covers must stay private even when a guest knows the image URL.
  type Row = PublishedMediaAsset & { document: unknown; contents: unknown[] };
  const [row] = await prisma.$queryRaw<Row[]>(Prisma.sql`
    WITH preview AS (
      SELECT w.id_website, w.id_agency, r.document, COALESCE((
        SELECT jsonb_agg(pr.content)
        ${draftPackages}
        AND (pr.content ->> 'coverAssetId' = ${assetId}
          OR pr.content -> 'galleryAssetIds' @> jsonb_build_array(${assetId}::text))
      ), '[]'::jsonb) AS contents
      ${source}
    )
    SELECT a.source, a.library_key, a.storage_key, a.id_agency, a.website_id,
           preview.document, preview.contents
    FROM preview
    JOIN "WebMediaAsset" a
      ON a.website_id = preview.id_website AND a.id_agency = preview.id_agency
    WHERE a.public_id = ${assetId} AND a.status = 'READY'
  `);
  if (!row) return null;
  const { document, contents, ...asset } = row;
  const parsed = websiteDocumentSchema.safeParse(document);
  if (!parsed.success) return null;
  if (websiteAssetIds(parsed.data).includes(assetId)) return asset;
  return contents.some((value) => {
    const content = packageContentSchema.safeParse(value);
    return content.success && packageAssetIds(content.data).includes(assetId);
  })
    ? asset
    : null;
}
