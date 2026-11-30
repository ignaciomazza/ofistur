import { Prisma, type WebMediaAsset } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  websiteAssetIds,
  websiteDocumentSchema,
} from "@/lib/websites/document";
import { packageAssetIds } from "@/lib/web-packages/content";
import {
  publishedPackageViews,
  type PublishedPackageRow,
} from "@/lib/web-packages/publication";
import { resolveWebsitePilot } from "./pilot";

type PublishedRow = {
  id: string;
  websiteId: number;
  agencyId: number;
  document: unknown;
  packageRows: PublishedPackageRow[];
};
export type PublishedMediaAsset = Pick<
  WebMediaAsset,
  "source" | "library_key" | "storage_key" | "id_agency" | "website_id"
>;
type PublishedMediaRow = PublishedMediaAsset &
  Pick<PublishedRow, "document" | "packageRows">;
const validId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
export type PublishedWebsiteLookup = string | { hostname: string };

function publishedWebsiteFilter(lookup: PublishedWebsiteLookup) {
  const pilot = resolveWebsitePilot();
  if (pilot.kind === "closed") return null;
  const agency = pilot.kind === "agency"
    ? Prisma.sql`AND w.id_agency = ${pilot.agencyId}`
    : Prisma.empty;
  if (typeof lookup === "string")
    return validId(lookup) ? Prisma.sql`w.public_id = ${lookup} ${agency}` : null;
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "WebsiteDomain" d
    WHERE d.website_id = w.id_website AND d.verified_hostname = ${lookup.hostname}
  ) ${agency}`;
}

// Both reads use one PostgreSQL statement/snapshot. Only published revision
// pointers are followed, and each revision must belong to its owner.
// Media requests return only packages that might reference that asset.
function packageProjection(assetId?: string) {
  const filter =
    assetId === undefined
      ? Prisma.empty
      : Prisma.sql`AND (
          pr.content ->> 'coverAssetId' = ${assetId}
          OR pr.content -> 'galleryAssetIds' @> jsonb_build_array(${assetId}::text)
        )`;
  return Prisma.sql`COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', p.public_id, 'slug', p.slug, 'status', p.status, 'content', pr.content
    ))
    FROM "WebPackage" p
    JOIN "WebPackageRevision" pr
      ON pr.id_revision = p.published_revision_id AND pr.package_id = p.id_package
    WHERE p.website_id = w.id_website AND p.status = 'PUBLISHED'
    ${filter}
  ), '[]'::jsonb) AS "packageRows"`;
}

/** Fresh on every call; React request memoization belongs in the page layer. */
export async function readPublishedWebsite(lookup: PublishedWebsiteLookup) {
  const website = publishedWebsiteFilter(lookup);
  if (!website) return null;
  const [row] = await prisma.$queryRaw<PublishedRow[]>(Prisma.sql`
    SELECT w.public_id AS id, w.id_website AS "websiteId", w.id_agency AS "agencyId",
      r.document, ${packageProjection()}
    FROM "Website" w
    JOIN "WebsiteRevision" r
      ON r.id_revision = w.published_revision_id AND r.website_id = w.id_website
    WHERE ${website} AND w.is_published = true
  `);
  if (!row) return null;
  const document = websiteDocumentSchema.safeParse(row.document);
  if (!document.success) return null;
  return {
    id: row.id,
    websiteId: row.websiteId,
    agencyId: row.agencyId,
    document: document.data,
    packages: publishedPackageViews(row.packageRows),
  };
}

/** Authorization is rechecked for every image request, without reading drafts. */
export async function readPublishedMediaAsset(
  lookup: PublishedWebsiteLookup,
  assetId: string,
) {
  const website = publishedWebsiteFilter(lookup);
  if (!website || !validId(assetId)) return null;
  const [row] = await prisma.$queryRaw<PublishedMediaRow[]>(Prisma.sql`
    SELECT a.source, a.library_key, a.storage_key, a.id_agency, a.website_id,
      r.document, ${packageProjection(assetId)}
    FROM "WebMediaAsset" a
    JOIN "Website" w ON w.id_website = a.website_id AND w.id_agency = a.id_agency
    JOIN "WebsiteRevision" r
      ON r.id_revision = w.published_revision_id AND r.website_id = w.id_website
    WHERE ${website} AND w.is_published = true
      AND a.public_id = ${assetId} AND a.status = 'READY'
  `);
  if (!row) return null;
  const document = websiteDocumentSchema.safeParse(row.document);
  if (!document.success) return null;
  if (
    !websiteAssetIds(document.data).includes(assetId) &&
    !publishedPackageViews(row.packageRows).some((p) =>
      packageAssetIds(p.content).includes(assetId),
    )
  )
    return null;
  return {
    source: row.source,
    library_key: row.library_key,
    storage_key: row.storage_key,
    id_agency: row.id_agency,
    website_id: row.website_id,
  };
}
