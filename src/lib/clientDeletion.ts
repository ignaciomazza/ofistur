import { Prisma } from "@prisma/client";

/** Recheck references while holding the client row, before deleting its identity. */
export async function deleteClientIfUnused(
  tx: Prisma.TransactionClient,
  agencyId: number,
  clientId: number,
): Promise<"deleted" | "not_found" | "has_movements"> {
  const locked = await tx.$queryRaw<Array<{ id_client: number }>>(Prisma.sql`
    SELECT "id_client" FROM "Client"
    WHERE "id_client" = ${clientId} AND "id_agency" = ${agencyId}
    FOR UPDATE
  `);
  if (locked.length !== 1) return "not_found";

  const client = await tx.client.findFirst({
    where: { id_client: clientId, id_agency: agencyId },
    select: {
      bookings: { select: { id_booking: true }, take: 1 },
      titular_bookings: { select: { id_booking: true }, take: 1 },
      invoices: { select: { id_invoice: true }, take: 1 },
    },
  });
  if (!client) return "not_found";
  if (
    client.bookings.length ||
    client.titular_bookings.length ||
    client.invoices.length
  )
    return "has_movements";

  const where = { id_agency: agencyId, client_id: clientId };
  const counts = await Promise.all([
    tx.invoiceIssuanceAttempt.count({ where }),
    tx.travelGroupPassenger.count({ where }),
    tx.travelGroupClientPayment.count({ where }),
    tx.travelGroupReceipt.count({
      where: {
        id_agency: agencyId,
        OR: [{ client_id: clientId }, { client_ids: { has: clientId } }],
      },
    }),
    tx.travelGroupInvoice.count({ where }),
  ]);
  if (counts.some((count) => count > 0)) return "has_movements";

  await tx.client.delete({ where: { id_client: clientId } });
  return "deleted";
}
