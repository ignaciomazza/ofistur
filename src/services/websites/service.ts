import { packageViews } from "@/services/web-packages/service";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { AuthContext } from "@/lib/auth";
import type { WebsiteDocument, WebsiteState } from "@/types/websites";
import { createWebsiteDocument } from "@/lib/websites/elements";
import {
  websiteAssetIds,
  websiteDocumentSchema,
  websiteMutationSchema,
  websitePublicationIssues,
} from "@/lib/websites/document";
import {
  canEditWebsite,
  canPublishWebsite,
  requireWebsitePublisher,
} from "./auth";
import { WebsiteError } from "./errors";

type Tx = Prisma.TransactionClient;
const asJson = (document: WebsiteDocument) =>
  document as unknown as Prisma.InputJsonValue;

async function assertAssets(
  tx: Tx,
  agencyId: number,
  websiteId: number,
  document: WebsiteDocument,
) {
  const ids = websiteAssetIds(document);
  if (!ids.length) return;
  const count = await tx.webMediaAsset.count({
    where: {
      public_id: { in: ids },
      id_agency: agencyId,
      website_id: websiteId,
      status: "READY",
    },
  });
  if (count !== ids.length)
    throw new WebsiteError(
      422,
      "invalid-media",
      "Hay imágenes que no están disponibles para este sitio.",
    );
}

export async function readWebsite(
  auth: AuthContext,
  db: Tx = prisma,
): Promise<WebsiteState | null> {
  if (!canEditWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para administrar la web.",
    );
  const site = await db.website.findUnique({
    where: { id_agency: auth.id_agency },
  });
  if (!site) return null;
  const [revisions, draft] = await Promise.all([
    db.websiteRevision.findMany({
      where: { website_id: site.id_website },
      orderBy: { number: "desc" },
      take: 100,
      select: {
        id_revision: true,
        public_id: true,
        number: true,
        created_at: true,
      },
    }),
    db.websiteRevision.findFirst({
      where: {
        website_id: site.id_website,
        id_revision: site.draft_revision_id ?? -1,
      },
      select: { document: true },
    }),
  ]);
  if (!draft)
    throw new WebsiteError(
      409,
      "missing-draft",
      "No se encontró el borrador del sitio.",
    );
  return {
    id: site.public_id,
    packages: await packageViews(site.id_website, false, db),
    version: site.version,
    isPublished: site.is_published,
    publicUrl: `/w/${site.public_id}`,
    document: websiteDocumentSchema.parse(draft.document),
    revisions: revisions.map((r) => ({
      id: r.public_id,
      number: r.number,
      createdAt: r.created_at.toISOString(),
      isDraft: r.id_revision === site.draft_revision_id,
      isPublished:
        site.is_published && r.id_revision === site.published_revision_id,
    })),
    canEdit: canEditWebsite(auth.role),
    canPublish: canPublishWebsite(auth.role),
  };
}

export async function createWebsite(auth: AuthContext) {
  if (!canEditWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para crear la web.",
    );
  try {
    return await prisma.$transaction(async (tx) => {
      const agency = await tx.agency.findUnique({
        where: { id_agency: auth.id_agency },
        select: { name: true },
      });
      if (!agency)
        throw new WebsiteError(
          404,
          "agency-not-found",
          "No se encontró tu agencia.",
        );
      const document = websiteDocumentSchema.parse(
        createWebsiteDocument(agency.name.slice(0, 100) || "Mi agencia"),
      );
      const site = await tx.website.create({
        data: { id_agency: auth.id_agency, version: 1 },
      });
      const revision = await tx.websiteRevision.create({
        data: {
          website_id: site.id_website,
          number: 1,
          document: asJson(document),
          created_by: auth.id_user,
        },
      });
      await tx.website.update({
        where: { id_website: site.id_website },
        data: { draft_revision_id: revision.id_revision },
      });
      return readWebsite(auth, tx);
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new WebsiteError(
        409,
        "already-exists",
        "Tu agencia ya tiene un sitio. Recargá para abrirlo.",
      );
    throw error;
  }
}

export async function mutateWebsite(auth: AuthContext, input: unknown) {
  const mutation = websiteMutationSchema.parse(input);
  if (!canEditWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para editar la web.",
    );
  if (mutation.action === "publish" || mutation.action === "unpublish")
    requireWebsitePublisher(auth);
  return prisma.$transaction(async (tx) => {
    const site = await tx.website.findUnique({
      where: { id_agency: auth.id_agency },
    });
    if (!site)
      throw new WebsiteError(404, "not-found", "Primero creá tu sitio.");
    if (site.version !== mutation.expectedVersion)
      throw new WebsiteError(
        409,
        "revision-conflict",
        "El sitio cambió en otra sesión. Recargá antes de continuar.",
      );
    // The conditional update serializes concurrent writers. Every subsequent operation rolls back on failure.
    const claimed = await tx.website.updateMany({
      where: {
        id_website: site.id_website,
        id_agency: auth.id_agency,
        version: mutation.expectedVersion,
      },
      data: { version: { increment: 1 } },
    });
    if (claimed.count !== 1)
      throw new WebsiteError(
        409,
        "revision-conflict",
        "El sitio cambió en otra sesión. Recargá antes de continuar.",
      );
    if (mutation.action === "unpublish") {
      await tx.website.update({
        where: { id_website: site.id_website },
        data: { is_published: false },
      });
      return readWebsite(auth, tx);
    }
    let document: WebsiteDocument;
    if (mutation.action === "save") document = mutation.document;
    else {
      const revision = await tx.websiteRevision.findFirst({
        where: {
          website_id: site.id_website,
          ...(mutation.action === "restore"
            ? { public_id: mutation.revisionId }
            : { id_revision: site.draft_revision_id ?? -1 }),
        },
      });
      if (!revision)
        throw new WebsiteError(
          404,
          "revision-not-found",
          "No se encontró esa revisión en tu sitio.",
        );
      document = websiteDocumentSchema.parse(revision.document);
    }
    await assertAssets(tx, auth.id_agency, site.id_website, document);
    if (mutation.action === "publish") {
      const packages = await packageViews(site.id_website, true, tx);
      const issues = websitePublicationIssues(
        document,
        new Set(packages.map((p) => `/viajes/${p.slug}`)),
      );
      for (const p of packages)
        if (
          document.pages.some(
            (page) =>
              !page.packageTemplate && page.path === `/viajes/${p.slug}`,
          )
        )
          issues.push(
            `La página /viajes/${p.slug} ocupa la ficha de un paquete publicado. Pausá el paquete o cambiá la dirección de la página.`,
          );
      if (
        packages.length &&
        !document.pages.some((page) => page.packageTemplate)
      )
        issues.push(
          "El sitio necesita la ficha de paquetes mientras haya propuestas publicadas.",
        );
      if (issues.length)
        throw new WebsiteError(
          422,
          "publication-incomplete",
          "Completá los elementos antes de publicar.",
          issues,
        );
      await tx.website.update({
        where: { id_website: site.id_website },
        data: {
          published_revision_id: site.draft_revision_id,
          is_published: true,
        },
      });
    } else {
      const revision = await tx.websiteRevision.create({
        data: {
          website_id: site.id_website,
          number: site.version + 1,
          document: asJson(document),
          created_by: auth.id_user,
        },
      });
      await tx.website.update({
        where: { id_website: site.id_website },
        data: { draft_revision_id: revision.id_revision },
      });
    }
    // Return the state while holding the claimed row lock, not a later writer's snapshot.
    return readWebsite(auth, tx);
  });
}

// Preserve the existing service entry point for callers outside the public route.
export { readPublishedWebsite } from "./publication";
