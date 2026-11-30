import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { isGroupPaymentInstallment } from "@/lib/groups/clientPaymentRecordType";
import { deriveClientPaymentStatus } from "@/lib/groups/financeShared";

export async function listGroupPaymentPlans(args: {
  agencyId: number;
  take: number;
  cursor: number | null;
  q: string;
  clientId?: number;
  serviceId?: number;
  currency?: string;
  status?: Prisma.StringFilter | string;
  dueDate?: Prisma.DateTimeFilter | Date;
}) {
  const { agencyId, take, q } = args;
  const where: Prisma.TravelGroupClientPaymentWhereInput = {
    id_agency: agencyId,
    ...(args.clientId ? { client_id: args.clientId } : {}),
    ...(args.currency ? { currency: args.currency } : {}),
    ...(args.serviceId ? { service_ref: String(args.serviceId) } : {}),
    ...(args.status ? { status: args.status } : {}),
    ...(args.dueDate ? { due_date: args.dueDate } : {}),
  };
  if (q) {
    const [clients, groups] = await Promise.all([
      prisma.client.findMany({
        where: {
          id_agency: agencyId,
          OR: [
            { first_name: { contains: q, mode: "insensitive" } },
            { last_name: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id_client: true },
      }),
      prisma.travelGroup.findMany({
        where: {
          id_agency: agencyId,
          name: { contains: q, mode: "insensitive" },
        },
        select: { id_travel_group: true },
      }),
    ]);
    const number = Number(q);
    where.OR = [
      { concept: { contains: q, mode: "insensitive" } },
      { client_id: { in: clients.map((c) => c.id_client) } },
      { travel_group_id: { in: groups.map((g) => g.id_travel_group) } },
      ...(Number.isSafeInteger(number) && number > 0
        ? [
            { agency_travel_group_client_payment_id: number },
            { id_travel_group_client_payment: number },
          ]
        : []),
    ];
  }
  type Payment = Prisma.TravelGroupClientPaymentGetPayload<
    Record<string, never>
  >;
  const rows: Payment[] = [];
  let cursor = args.cursor;
  let exhausted = false;
  // Assignments are sale values, not installments. Classify legacy rows before
  // paginating so a page of assignments cannot hide real payment plans.
  while (rows.length <= take && !exhausted) {
    const batch = await prisma.travelGroupClientPayment.findMany({
      where: {
        ...where,
        ...(cursor ? { id_travel_group_client_payment: { lt: cursor } } : {}),
      },
      take: 200,
      orderBy: { id_travel_group_client_payment: "desc" },
    });
    rows.push(...batch.filter(isGroupPaymentInstallment));
    cursor = batch.at(-1)?.id_travel_group_client_payment ?? null;
    exhausted = batch.length < 200;
  }
  const hasMore = rows.length > take;
  const selected = rows.slice(0, take);
  const [clients, groups] = await Promise.all([
    prisma.client.findMany({
      where: {
        id_agency: agencyId,
        id_client: { in: selected.map((p) => p.client_id) },
      },
      select: { id_client: true, first_name: true, last_name: true },
    }),
    prisma.travelGroup.findMany({
      where: {
        id_agency: agencyId,
        id_travel_group: { in: selected.map((p) => p.travel_group_id) },
      },
      select: {
        id_travel_group: true,
        agency_travel_group_id: true,
        name: true,
      },
    }),
  ]);
  return {
    items: selected.map((payment) => ({
      id: payment.id_travel_group_client_payment,
      number: payment.agency_travel_group_client_payment_id,
      groupId: payment.travel_group_id,
      group:
        groups.find((g) => g.id_travel_group === payment.travel_group_id) ??
        null,
      passengerId: payment.travel_group_passenger_id,
      client: clients.find((c) => c.id_client === payment.client_id) ?? null,
      concept: payment.concept,
      amount: Number(payment.amount),
      currency: payment.currency,
      due_date: payment.due_date.toISOString(),
      status: payment.status,
      derived_status: deriveClientPaymentStatus(
        payment.status,
        payment.due_date,
      ).derivedStatus,
    })),
    nextCursor: hasMore
      ? (selected.at(-1)?.id_travel_group_client_payment ?? null)
      : null,
  };
}
