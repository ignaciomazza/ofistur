import type { PrismaClient } from "@prisma/client";
import { createPackageContent } from "@/lib/web-packages/content";

/** Reusable, deliberately heavy fixture for an empty website owned by QA only. */
export async function seedPackageCatalog(
  db: PrismaClient,
  websiteId: number,
  agencyId: number,
  userId: number,
  assetId: string,
) {
  const agency = await db.agency.findUniqueOrThrow({
    where: { id_agency: agencyId },
    select: { tax_id: true },
  });
  if (!/^(websites-test-|qa-catalog-)/.test(agency.tax_id))
    throw Error("The catalog fixture requires its own QA agency");
  if (await db.webPackage.count({ where: { website_id: websiteId } }))
    throw Error("The catalog fixture requires an empty QA website");
  const states = ["DRAFT", "PUBLISHED", "PAUSED", "ARCHIVED"];
  await db.$transaction(
    async (tx) => {
      await tx.webPackage.createMany({
        data: Array.from({ length: 100 }, (_, i) => ({
          website_id: websiteId,
          slug: `qa-paquete-${String(i + 1).padStart(3, "0")}`,
          status: states[i % 4],
          version: 3,
        })),
      });
      const rows = await tx.webPackage.findMany({
        where: { website_id: websiteId },
        orderBy: { id_package: "asc" },
      });
      const base = createPackageContent();
      Object.assign(base, {
        summary: "Una propuesta ficticia para comprobar el catálogo paginado.",
        coverAssetId: assetId,
        coverAlt: "Imagen ilustrativa de prueba",
        scope:
          "Los servicios y condiciones se acuerdan con el equipo de prueba.",
        demo: true,
        contact: { name: "Equipo QA", whatsapp: "5491100000000" },
        description: "Descripción privada de prueba. ".repeat(300),
        itinerary: "Recorrido ilustrativo. ".repeat(150),
        conditions: "Condiciones de demostración. ".repeat(100),
      });
      base.duration.mode =
        base.schedule.mode =
        base.pricing.mode =
          "ON_REQUEST";
      await tx.webPackageRevision.createMany({
        data: rows.flatMap((row, i) =>
          [1, 2, 3].map((number) => ({
            package_id: row.id_package,
            number,
            created_by: userId,
            content: {
              ...base,
              title:
                i === 7
                  ? "Iguazú sorpresa"
                  : i === 69
                    ? "África especial"
                    : `Paquete ${String(i + 1).padStart(3, "0")}`,
              destination: i === 69 ? "Iguazú · Misiones" : "Argentina",
              order: 100 - i,
              ...(i === 73 && number === 2
                ? {
                    schedule: {
                      mode: "FIXED",
                      departures: [{ date: "2000-01-01", returnDate: "" }],
                      periods: [],
                    },
                  }
                : {}),
            },
          })),
        ),
      });
      await tx.$executeRaw`
      UPDATE "WebPackage" p SET draft_revision_id=d.id_revision,
        published_revision_id=CASE WHEN p.status='DRAFT' THEN NULL ELSE pr.id_revision END
      FROM "WebPackageRevision" d, "WebPackageRevision" pr
      WHERE p.website_id=${websiteId} AND d.package_id=p.id_package AND d.number=3
        AND pr.package_id=p.id_package AND pr.number=2
    `;
    },
    { timeout: 15000 },
  );
}
