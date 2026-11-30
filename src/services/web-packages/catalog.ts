import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { AuthContext } from "@/lib/auth";
import type {
  WebPackageCatalogItem,
  WebPackageCatalogPage,
  WebPackageContent,
  WebPackageSiteContext,
} from "@/types/webPackages";
import { canEditWebsite, canPublishWebsite } from "@/services/websites/auth";
import { WebsiteError } from "@/services/websites/errors";
import {
  visitWebsiteElements,
  websiteDocumentSchema,
} from "@/lib/websites/document";
import {
  createPackageContent,
  packageAvailable,
  packageContentSchema,
  packageLabels,
} from "@/lib/web-packages/content";
import {
  packageCatalogQuerySchema,
  paginatePackageIndex,
  type PackageCatalogIndexEntry,
} from "@/lib/web-packages/catalog";

function requireEditor(auth: AuthContext) {
  if (!canEditWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para administrar paquetes.",
    );
}
export async function readPackageSiteContext(
  auth: AuthContext,
): Promise<WebPackageSiteContext | null> {
  requireEditor(auth);
  const site = await prisma.website.findUnique({
    where: { id_agency: auth.id_agency },
    select: {
      public_id: true,
      is_published: true,
      draftRevision: { select: { document: true, website_id: true } },
      id_website: true,
    },
  });
  if (!site) return null;
  const defaultContact = createPackageContent().contact;
  const document =
    site.draftRevision?.website_id === site.id_website
      ? websiteDocumentSchema.safeParse(site.draftRevision.document)
      : null;
  if (document?.success)
    visitWebsiteElements(document.data, (n) => {
      if (
        defaultContact.whatsapp ||
        n.type !== "button" ||
        !n.href.startsWith("https://wa.me/")
      )
        return;
      const phone = new URL(n.href).pathname.slice(1);
      if (/^[1-9]\d{7,14}$/.test(phone))
        Object.assign(defaultContact, {
          name: `Equipo de ${document.data.name}`,
          whatsapp: phone,
        });
    });
  return {
    id: site.public_id,
    publicUrl: `/w/${site.public_id}`,
    isPublished: site.is_published,
    canPublish: canPublishWebsite(auth.role),
    defaultContact,
  };
}

type PreviewRow = {
  id: string;
  slug: string;
  status: WebPackageCatalogItem["status"];
  hasUnpublishedChanges: boolean;
  preview: Partial<WebPackageContent>;
  publishedSchedule: unknown;
};
export async function listPackageCatalog(
  auth: AuthContext,
  input: unknown,
): Promise<WebPackageCatalogPage> {
  requireEditor(auth);
  const query = packageCatalogQuerySchema.parse(input);
  return prisma.$transaction(
    async (tx) => {
      const site = await tx.website.findUnique({
        where: { id_agency: auth.id_agency },
        select: { id_website: true },
      });
      if (!site)
        throw new WebsiteError(
          404,
          "not-found",
          "Primero creá el sitio de tu agencia.",
        );
      // The stage's 100-package limit bounds this index. Use the same Intl/search
      // rules as before, without a database extension or a platform-specific collation.
      const index = await tx.$queryRaw<PackageCatalogIndexEntry[]>`
      SELECT p.public_id AS id, p.id_package AS sequence, p.status,
        r.content->>'title' AS title, r.content->>'destination' AS destination,
        (r.content->>'order')::integer AS "order"
      FROM "WebPackage" p JOIN "WebPackageRevision" r
        ON r.id_revision=p.draft_revision_id AND r.package_id=p.id_package
      WHERE p.website_id=${site.id_website}
    `;
      const { ids, ...pagination } = paginatePackageIndex(index, query);
      if (!ids.length) return { ...pagination, items: [] };
      // Only the chosen page is hydrated, without descriptions, contacts or history.
      const rows = await tx.$queryRaw<PreviewRow[]>(Prisma.sql`
      SELECT p.public_id AS id, p.slug, p.status,
        p.draft_revision_id IS DISTINCT FROM p.published_revision_id AS "hasUnpublishedChanges",
        jsonb_build_object('title',r.content->'title','destination',r.content->'destination',
          'coverAssetId',r.content->'coverAssetId','demo',r.content->'demo',
          'pricing',(r.content->'pricing') || '{"conditions":""}'::jsonb) AS preview,
        pr.content->'schedule' AS "publishedSchedule"
      FROM "WebPackage" p JOIN "WebPackageRevision" r
        ON r.id_revision=p.draft_revision_id AND r.package_id=p.id_package
      LEFT JOIN "WebPackageRevision" pr
        ON pr.id_revision=p.published_revision_id AND pr.package_id=p.id_package
      WHERE p.website_id=${site.id_website} AND p.public_id IN (${Prisma.join(ids)})
    `);
      const items = new Map(
        rows.map((row) => {
          const content = packageContentSchema.parse({
            ...createPackageContent(),
            ...row.preview,
          });
          const published = packageContentSchema.safeParse({
            ...createPackageContent(),
            schedule: row.publishedSchedule,
          });
          const item: WebPackageCatalogItem = {
            id: row.id,
            slug: row.slug,
            status: row.status,
            title: content.title,
            destination: content.destination,
            coverAssetId: content.coverAssetId,
            demo: content.demo,
            price: packageLabels(content).price.split("\n")[0],
            hasUnpublishedChanges: row.hasUnpublishedChanges,
            publicationExpired:
              row.status === "PUBLISHED" &&
              published.success &&
              !packageAvailable(published.data),
          };
          return [row.id, item];
        }),
      );
      return { ...pagination, items: ids.map((id) => items.get(id)!) };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
