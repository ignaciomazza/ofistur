import type { Prisma } from "@prisma/client";

export async function countGroupFiscalActivity(
  db: Pick<Prisma.TransactionClient, "invoice" | "invoiceIssuanceAttempt">,
  args: {
    agencyId: number;
    groupId: number;
    passengerId?: number | null;
    passengerIds?: number[];
    serviceId?: number;
    departureId?: number | null;
    includeInactiveAttempts?: boolean;
  },
) {
  const passengerScope = {
    id_agency: args.agencyId,
    travel_group_id: args.groupId,
    ...(args.passengerId
      ? { id_travel_group_passenger: args.passengerId }
      : args.passengerIds?.length
        ? { id_travel_group_passenger: { in: args.passengerIds } }
        : {}),
    ...(args.departureId === undefined
      ? {}
      : { travel_group_departure_id: args.departureId }),
  };
  const [invoices, attempts] = await Promise.all([
    db.invoice.count({
      where: {
        id_agency: args.agencyId,
        travel_group_id: args.groupId,
        groupPassenger: passengerScope,
        ...(args.serviceId
          ? { InvoiceItem: { some: { group_service_ref: args.serviceId } } }
          : {}),
      },
    }),
    db.invoiceIssuanceAttempt.count({
      where: {
        id_agency: args.agencyId,
        groupPassenger: passengerScope,
        ...(args.includeInactiveAttempts
          ? {}
          : {
              status: {
                in: [
                  "PENDING",
                  "PREPARING",
                  "PROCESSING",
                  "AUTHORIZED",
                  "REVIEW_REQUIRED",
                ],
              },
            }),
      },
    }),
  ]);
  return { invoices, attempts };
}
