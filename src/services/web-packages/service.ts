import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { AuthContext } from "@/lib/auth";
import type {
  WebPackageContent,
  WebPackageState,
  WebPackageView,
} from "@/types/webPackages";
import {
  packageAssetIds,
  packageAvailable,
  packageContentSchema,
  packagePublicationIssues,
  packageSlugSchema,
} from "@/lib/web-packages/content";
import {
  canEditWebsite,
  requireWebsitePublisher,
} from "@/services/websites/auth";
import { WebsiteError } from "@/services/websites/errors";
import { z } from "zod";
import { publishedPackageViews } from "@/lib/web-packages/publication";
type Tx = Prisma.TransactionClient;
const json = (c: WebPackageContent) => c as unknown as Prisma.InputJsonValue;
const revisionSelect = {
  id_revision: true,
  package_id: true,
  public_id: true,
  number: true,
  content: true,
  created_at: true,
} as const;
const packageDetailInclude = {
  draftRevision: { select: revisionSelect },
  publishedRevision: { select: { content: true } },
  revisions: {
    select: {
      public_id: true,
      id_revision: true,
      number: true,
      created_at: true,
    },
    orderBy: { number: "desc" as const },
    take: 50,
  },
} satisfies Prisma.WebPackageInclude;
type PackageDetailRow = Prisma.WebPackageGetPayload<{
  include: typeof packageDetailInclude;
}>;
function packageState(p: PackageDetailRow): WebPackageState[] {
  if (!p.draftRevision || p.draftRevision.package_id !== p.id_package)
    return [];
  const content = packageContentSchema.parse(p.draftRevision.content);
  const published = packageContentSchema.safeParse(
    p.publishedRevision?.content,
  );
  return [
    {
      id: p.public_id,
      slug: p.slug,
      version: p.version,
      status: p.status as WebPackageState["status"],
      content,
      hasUnpublishedChanges: p.draft_revision_id !== p.published_revision_id,
      publicationExpired:
        p.status === "PUBLISHED" &&
        published.success &&
        !packageAvailable(published.data),
      issues: packagePublicationIssues(content),
      revisions: p.revisions.map((r) => ({
        id: r.public_id,
        number: r.number,
        createdAt: r.created_at.toISOString(),
        isDraft: r.id_revision === p.draft_revision_id,
        isPublished: r.id_revision === p.published_revision_id,
      })),
    },
  ];
}
export async function readPackage(
  auth: AuthContext,
  id: string,
  tx: Tx = prisma,
): Promise<WebPackageState> {
  if (!canEditWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para administrar paquetes.",
    );
  z.string().uuid().parse(id);
  const row = await tx.webPackage.findFirst({
    where: { public_id: id, website: { id_agency: auth.id_agency } },
    include: packageDetailInclude,
  });
  if (!row)
    throw new WebsiteError(
      404,
      "not-found",
      "No encontramos el paquete en tu agencia.",
    );
  const [item] = packageState(row);
  if (!item)
    throw new WebsiteError(
      409,
      "missing-draft",
      "No se encontró el borrador del paquete.",
    );
  return item;
}
async function siteFor(auth: AuthContext, tx: Tx) {
  if (!canEditWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para administrar paquetes.",
    );
  const site = await tx.website.findUnique({
    where: { id_agency: auth.id_agency },
  });
  if (!site)
    throw new WebsiteError(
      404,
      "not-found",
      "Primero creá el sitio de tu agencia.",
    );
  return site;
}
async function assertAssets(
  tx: Tx,
  websiteId: number,
  agencyId: number,
  c: WebPackageContent,
) {
  const ids = packageAssetIds(c);
  if (!ids.length) return;
  const count = await tx.webMediaAsset.count({
    where: {
      website_id: websiteId,
      id_agency: agencyId,
      public_id: { in: ids },
      status: "READY",
    },
  });
  if (count !== ids.length)
    throw new WebsiteError(
      422,
      "invalid-media",
      "Las imágenes deben pertenecer a este sitio y estar disponibles.",
    );
}
export async function listPackages(
  auth: AuthContext,
  tx: Tx = prisma,
): Promise<WebPackageState[]> {
  const site = await siteFor(auth, tx);
  const rows = await tx.webPackage.findMany({
    where: { website_id: site.id_website },
    orderBy: { id_package: "desc" },
    include: packageDetailInclude,
  });
  return rows.flatMap(packageState);
}

export async function packageViews(
  websiteId: number,
  publicOnly: boolean,
  tx: Tx = prisma,
): Promise<WebPackageView[]> {
  if (publicOnly) {
    const rows = await tx.webPackage.findMany({
      where: { website_id: websiteId, status: "PUBLISHED" },
      select: {
        public_id: true,
        slug: true,
        status: true,
        publishedRevision: { select: { content: true } },
      },
    });
    return publishedPackageViews(
      rows.map((p) => ({
        id: p.public_id,
        slug: p.slug,
        status: p.status,
        content: p.publishedRevision?.content,
      })),
    );
  }
  const rows = await tx.webPackage.findMany({
    where: { website_id: websiteId, status: { not: "ARCHIVED" } },
    select: {
      public_id: true,
      slug: true,
      status: true,
      draftRevision: { select: { content: true } },
    },
  });
  return rows
    .flatMap((p): WebPackageView[] => {
      const parsed = packageContentSchema.safeParse(p.draftRevision?.content);
      return parsed.success
        ? [
            {
              id: p.public_id,
              slug: p.slug,
              status: p.status as WebPackageState["status"],
              content: parsed.data,
            },
          ]
        : [];
    })
    .sort(
      (a, b) =>
        a.content.order - b.content.order ||
        a.content.title.localeCompare(b.content.title),
    );
}
const identity = {
  id: z.string().uuid(),
  expectedVersion: z.number().int().positive(),
};
export const packageMutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("create"),
      slug: packageSlugSchema,
      content: packageContentSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("save"),
      ...identity,
      content: packageContentSchema,
    })
    .strict(),
  z.object({ action: z.literal("publish"), ...identity }).strict(),
  z.object({ action: z.literal("pause"), ...identity }).strict(),
  z.object({ action: z.literal("archive"), ...identity }).strict(),
  z
    .object({
      action: z.literal("restore"),
      ...identity,
      revisionId: z.string().uuid(),
    })
    .strict(),
]);
type PackageListMutationResult = {
  packages: WebPackageState[];
  selectedId: string;
};
type PackageItemMutationResult = {
  package: WebPackageState;
  selectedId: string;
};
export function mutatePackage(
  auth: AuthContext,
  input: unknown,
): Promise<PackageListMutationResult>;
export function mutatePackage(
  auth: AuthContext,
  input: unknown,
  response: "item",
): Promise<PackageItemMutationResult>;
export async function mutatePackage(
  auth: AuthContext,
  input: unknown,
  response: "list" | "item" = "list",
) {
  const resultFor = async (
    tx: Tx,
    id: string,
  ): Promise<PackageListMutationResult | PackageItemMutationResult> =>
    response === "item"
      ? { package: await readPackage(auth, id, tx), selectedId: id }
      : { packages: await listPackages(auth, tx), selectedId: id };

  if (!canEditWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para administrar paquetes.",
    );
  const mutation = packageMutationSchema.parse(input);
  if (["publish", "pause", "archive"].includes(mutation.action))
    requireWebsitePublisher(auth);
  try {
    return await prisma.$transaction(
      async (tx) => {
        // Design and package publication share a lock. Always acquire the site
        // before the package, then read fresh revision pointers after waiting.
        await tx.$queryRaw`SELECT id_website FROM "Website" WHERE id_agency=${auth.id_agency} FOR UPDATE`;
        const site = await siteFor(auth, tx);
        if (mutation.action === "create") {
          if (
            (await tx.webPackage.count({
              where: { website_id: site.id_website },
            })) >= 100
          )
            throw new WebsiteError(
              422,
              "limit",
              "El sitio admite hasta 100 paquetes en esta etapa.",
            );
          if (!mutation.content.title.trim())
            throw new WebsiteError(
              422,
              "title-required",
              "Escribí un título para guardar el borrador.",
            );
          await assertAssets(
            tx,
            site.id_website,
            auth.id_agency,
            mutation.content,
          );
          const p = await tx.webPackage.create({
            data: { website_id: site.id_website, slug: mutation.slug },
          });
          const r = await tx.webPackageRevision.create({
            data: {
              package_id: p.id_package,
              number: 1,
              content: json(mutation.content),
              created_by: auth.id_user,
            },
          });
          await tx.webPackage.update({
            where: { id_package: p.id_package },
            data: { draft_revision_id: r.id_revision },
          });
          return resultFor(tx, p.public_id);
        }
        const p = await tx.webPackage.findFirst({
          where: { public_id: mutation.id, website_id: site.id_website },
        });
        if (!p)
          throw new WebsiteError(
            404,
            "not-found",
            "No encontramos el paquete en tu agencia.",
          );
        if (p.version !== mutation.expectedVersion)
          throw new WebsiteError(
            409,
            "revision-conflict",
            "El paquete cambió en otra sesión. Recargá la lista antes de continuar.",
          );
        const claimed = await tx.webPackage.updateMany({
          where: {
            id_package: p.id_package,
            version: mutation.expectedVersion,
          },
          data: { version: { increment: 1 } },
        });
        if (claimed.count !== 1)
          throw new WebsiteError(
            409,
            "revision-conflict",
            "El paquete cambió en otra sesión. Recargá la lista antes de continuar.",
          );
        if (mutation.action === "pause" || mutation.action === "archive") {
          await tx.webPackage.update({
            where: { id_package: p.id_package },
            data: {
              status: mutation.action === "pause" ? "PAUSED" : "ARCHIVED",
            },
          });
        } else {
          let content: WebPackageContent;
          if (mutation.action === "save") content = mutation.content;
          else {
            const r = await tx.webPackageRevision.findFirst({
              where: {
                package_id: p.id_package,
                ...(mutation.action === "restore"
                  ? { public_id: mutation.revisionId }
                  : { id_revision: p.draft_revision_id ?? -1 }),
              },
            });
            if (!r)
              throw new WebsiteError(
                404,
                "revision-not-found",
                "No encontramos esa revisión.",
              );
            content = packageContentSchema.parse(r.content);
          }
          if (!content.title.trim())
            throw new WebsiteError(
              422,
              "title-required",
              "Escribí un título para guardar.",
            );
          await assertAssets(tx, site.id_website, auth.id_agency, content);
          if (mutation.action === "publish") {
            const issues = packagePublicationIssues(content);
            if (issues.length)
              throw new WebsiteError(
                422,
                "publication-incomplete",
                "Completá la información antes de publicar.",
                issues,
              );
            const design = await tx.websiteRevision.findFirst({
              where: {
                website_id: site.id_website,
                id_revision: site.published_revision_id ?? -1,
              },
              select: { document: true },
            });
            const document = design?.document as
              | { pages?: { path: string; packageTemplate?: boolean }[] }
              | undefined;
            if (
              !site.is_published ||
              !document?.pages?.some((page) => page.packageTemplate)
            )
              throw new WebsiteError(
                422,
                "missing-template",
                "Primero publicá el diseño del sitio con una ficha de paquetes.",
              );
            if (
              document?.pages?.some(
                (page) =>
                  !page.packageTemplate && page.path === `/viajes/${p.slug}`,
              )
            )
              throw new WebsiteError(
                422,
                "route-conflict",
                "La dirección del paquete está ocupada por una página del sitio.",
              );
            await tx.webPackage.update({
              where: { id_package: p.id_package },
              data: {
                status: "PUBLISHED",
                published_revision_id: p.draft_revision_id,
              },
            });
          } else {
            const r = await tx.webPackageRevision.create({
              data: {
                package_id: p.id_package,
                number: p.version + 1,
                content: json(content),
                created_by: auth.id_user,
              },
            });
            await tx.webPackage.update({
              where: { id_package: p.id_package },
              data: { draft_revision_id: r.id_revision },
            });
          }
        }
        return resultFor(tx, p.public_id);
      },
      { timeout: 15000 },
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new WebsiteError(
        409,
        "slug-conflict",
        "Esa dirección ya está reservada. Elegí otra.",
      );
    throw error;
  }
}
