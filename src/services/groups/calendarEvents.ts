import prisma from "@/lib/prisma";
import { calendarTravelOverlaps } from "@/lib/calendarTravelDates";
import {
  toDateKeyInBuenosAiresLegacySafe,
  startOfDayUtcFromDateKeyInBuenosAires,
  endOfDayUtcFromDateKeyInBuenosAires,
} from "@/lib/buenosAiresDate";
import { isGroupPaymentInstallment } from "@/lib/groups/clientPaymentRecordType";
import { deriveClientPaymentStatus } from "@/lib/groups/financeShared";
import type { GroupFinancePermissions } from "@/lib/groups/financePermissions";

export async function getGroupCalendarEvents(args: {
  agencyId: number;
  userIds?: number[];
  mode: "bookings" | "services";
  context: "operations" | "finance";
  trips: boolean;
  from: string;
  to: string;
  dueFrom: string;
  dueTo: string;
  kinds: Set<string>;
  statuses: Set<string>;
  permissions: GroupFinancePermissions;
}) {
  if (args.context === "operations" && !args.trips) return [];
  if (
    args.context === "finance" &&
    !args.permissions.paymentPlans &&
    !args.permissions.operatorPayments
  )
    return [];
  const groups = await prisma.travelGroup.findMany({
    where: {
      id_agency: args.agencyId,
      ...(args.userIds ? { id_user: { in: args.userIds } } : {}),
    },
    include: {
      departures: true,
      passengers: {
        where: { travel_group_departure_id: null },
        select: { id_travel_group_passenger: true },
      },
      inventories: args.context === "operations" && args.mode === "services",
    },
  });
  const byId = new Map(groups.map((group) => [group.id_travel_group, group]));
  const groupIds = groups.map((g) => g.id_travel_group);
  if (!groupIds.length) return [];
  const range = { from: args.from || null, to: args.to || null };
  if (args.context === "operations")
    return groups.flatMap((group) => {
      if (args.mode === "services")
        return group.inventories.flatMap((service) => {
          const departure = group.departures.find(
            (d) =>
              d.id_travel_group_departure === service.travel_group_departure_id,
          );
          const date = departure?.departure_date ?? group.start_date;
          const returnDate = departure?.return_date ?? group.end_date;
          return calendarTravelOverlaps(date, returnDate, range)
            ? [
                {
                  id: `group-service-${service.id_travel_group_inventory}`,
                  title: `Grupal · ${service.label}`,
                  start: toDateKeyInBuenosAiresLegacySafe(date),
                  extendedProps: {
                    origin: "groups",
                    kind: "service",
                    groupId: group.id_travel_group,
                    details: group.name,
                    description: service.label,
                    serviceType: service.inventory_type,
                    returnDate,
                  },
                },
              ]
            : [];
        });
      const departures = group.departures
        .filter((d) =>
          calendarTravelOverlaps(d.departure_date, d.return_date, range),
        )
        .map((departure) => ({
          id: `group-departure-${departure.id_travel_group_departure}`,
          title: `Grupal · ${group.name} · ${departure.name}`,
          start: toDateKeyInBuenosAiresLegacySafe(departure.departure_date),
          extendedProps: {
            origin: "groups",
            kind: "booking",
            groupId: group.id_travel_group,
            details: departure.name,
            returnDate: departure.return_date,
          },
        }));
      if (
        (!group.departures.length || group.passengers.length) &&
        calendarTravelOverlaps(group.start_date, group.end_date, range)
      )
        departures.push({
          id: `group-trip-${group.id_travel_group}`,
          title: `Grupal · ${group.name}`,
          start: toDateKeyInBuenosAiresLegacySafe(group.start_date),
          extendedProps: {
            origin: "groups",
            kind: "booking",
            groupId: group.id_travel_group,
            details: group.name,
            returnDate: group.end_date,
          },
        });
      return departures;
    });
  const dueGte = startOfDayUtcFromDateKeyInBuenosAires(args.dueFrom);
  const dueLte = endOfDayUtcFromDateKeyInBuenosAires(args.dueTo);
  const where = {
    id_agency: args.agencyId,
    travel_group_id: { in: groupIds },
    ...(dueGte || dueLte
      ? {
          due_date: {
            ...(dueGte ? { gte: dueGte } : {}),
            ...(dueLte ? { lte: dueLte } : {}),
          },
        }
      : {}),
  };
  const [payments, dues] = await Promise.all([
    args.permissions.paymentPlans && args.kinds.has("client_payments")
      ? prisma.travelGroupClientPayment.findMany({ where })
      : Promise.resolve([]),
    args.permissions.operatorPayments && args.kinds.has("operator_dues")
      ? prisma.travelGroupOperatorDue.findMany({ where })
      : Promise.resolve([]),
  ]);
  const event = (
    row: {
      travel_group_id: number;
      status: string;
      due_date: Date;
      amount: unknown;
      currency: string;
      concept: string | null;
    },
    id: string,
    kind: string,
  ) => {
    const normalized =
      row.status === "PAGO"
        ? "PAGADA"
        : row.status === "CANCELADO"
          ? "CANCELADA"
          : row.status;
    const status = deriveClientPaymentStatus(
      normalized,
      row.due_date,
    ).derivedStatus;
    if (!args.statuses.has(status)) return [];
    return [
      {
        id,
        title: `Grupal · ${byId.get(row.travel_group_id)?.name} · ${row.concept || "Cuota"}`,
        start: toDateKeyInBuenosAiresLegacySafe(row.due_date),
        extendedProps: {
          origin: "groups",
          kind,
          groupId: row.travel_group_id,
          description: row.concept,
          amount: Number(row.amount),
          currency: row.currency,
          status,
        },
      },
    ];
  };
  return [
    ...payments
      .filter(isGroupPaymentInstallment)
      .flatMap((row) =>
        event(
          row,
          `group-plan-${row.id_travel_group_client_payment}`,
          "client_payment",
        ),
      ),
    ...dues.flatMap((row) =>
      event(
        row,
        `group-due-${row.id_travel_group_operator_due}`,
        "operator_due",
      ),
    ),
  ];
}
