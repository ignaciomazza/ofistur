import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  startOfDayUtcFromDateKeyInBuenosAires,
  endOfDayUtcFromDateKeyInBuenosAires,
  toDateKeyInBuenosAiresLegacySafe,
} from "@/lib/buenosAiresDate";
import { groupPassengerReportAmounts } from "@/lib/groups/reporting";
import { createPassengerBalances } from "@/lib/groups/passengerBalances";
import { addGroupReceiptToPaidByCurrency } from "@/lib/groups/groupReceiptDebtValidation";
import { readGroupReceiptPaymentsFromMetadata } from "@/lib/groups/groupReceiptMetadata";
import { groupOperatorCashLines } from "@/lib/groups/cashLines";
import { normalizeCurrencyCode } from "@/lib/groups/currency";
import type {
  GroupFinancialReportPage,
  GroupReportMoney,
} from "@/lib/groups/financialReportTypes";
import { GroupFinanceRequestError } from "@/lib/groups/groupFinanceMutationGuards";
import {
  groupOperatorDueStatus,
  groupOperatorScope,
  loadGroupOperatorActivity,
} from "@/services/groups/operatorDetail";

type Args = {
  agencyId: number;
  context: "balances" | "earnings" | "operators_insights";
  combined: boolean;
  from: string;
  to: string;
  dateMode: "creation" | "travel";
  q: string;
  ownerId: number | null;
  operatorId: number | null;
  minPaidPct: number;
  cursor: number | null;
  take: number;
};
function indexRows<T>(rows: T[], key: (row: T) => number) {
  const index = new Map<number, T[]>();
  for (const row of rows) {
    const id = key(row);
    const bucket = index.get(id);
    if (bucket) bucket.push(row);
    else index.set(id, [row]);
  }
  return index;
}
export async function loadGroupFinancialReport(
  args: Args,
): Promise<GroupFinancialReportPage> {
  const gte = args.from
    ? startOfDayUtcFromDateKeyInBuenosAires(args.from)
    : null;
  const lte = args.to ? endOfDayUtcFromDateKeyInBuenosAires(args.to) : null;
  const range = { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) };
  const operatorReport = args.context === "operators_insights";
  // The reporting scope below recognizes date-only departures saved at UTC midnight.
  const travelRange =
    operatorReport && gte
      ? { ...range, gte: new Date(`${args.from}T00:00:00.000Z`) }
      : range;
  const groupWhere: Prisma.TravelGroupWhereInput = {
    id_agency: args.agencyId,
    ...(args.ownerId ? { id_user: args.ownerId } : {}),
    ...(args.cursor ? { id_travel_group: { lt: args.cursor } } : {}),
    ...(gte || lte
      ? args.dateMode === "creation"
        ? { created_at: range }
        : {
            OR: [
              { start_date: travelRange },
              {
                departures: {
                  some: {
                    id_agency: args.agencyId,
                    departure_date: travelRange,
                  },
                },
              },
            ],
          }
      : {}),
    ...(args.q
      ? {
          AND: [
            {
              OR: [
                { name: { contains: args.q, mode: "insensitive" } },
                { code: { contains: args.q, mode: "insensitive" } },
                {
                  passengers: {
                    some: {
                      client: {
                        OR: [
                          {
                            first_name: {
                              contains: args.q,
                              mode: "insensitive",
                            },
                          },
                          {
                            last_name: {
                              contains: args.q,
                              mode: "insensitive",
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          ],
        }
      : {}),
  };
  const found = await prisma.travelGroup.findMany({
    where: groupWhere,
    take: args.take + 1,
    orderBy: { id_travel_group: "desc" },
    include: {
      departures: { where: { id_agency: args.agencyId } },
      passengers: !operatorReport,
    },
  });
  const groups = found.slice(0, args.take);
  const nextCursor =
    found.length > args.take ? groups.at(-1)!.id_travel_group : null;
  const groupInfo = (group: (typeof groups)[number]) => ({
    id: group.id_travel_group,
    number: group.agency_travel_group_id,
    name: group.name,
    creationDate: toDateKeyInBuenosAiresLegacySafe(group.created_at),
    departureDate: toDateKeyInBuenosAiresLegacySafe(group.start_date),
    returnDate: toDateKeyInBuenosAiresLegacySafe(group.end_date),
  });
  if (operatorReport) {
    if (!groups.length || !args.operatorId) return { items: [], nextCursor };
    const activity = await loadGroupOperatorActivity({
      agencyId: args.agencyId,
      groupIds: groups.map((group) => group.id_travel_group),
      operatorId: args.operatorId,
      includeCollected: true,
    });
    return {
      items: groups.flatMap((group) => {
        const [operator] = activity.forGroup(
          group.id_travel_group,
          groupOperatorScope(group, args),
        );
        return operator
          ? [
              {
                ...groupInfo(group),
                money: operator.money.map(
                  ({
                    currency,
                    operatorCollected,
                    operatorPaid,
                    operatorDue,
                  }) => ({
                    currency,
                    operatorCollected,
                    operatorPaid,
                    operatorDue,
                  }),
                ),
              },
            ]
          : [];
      }),
      nextCursor,
    };
  }
  if (
    args.combined &&
    groups.some((group) =>
      group.passengers.some((passenger) => passenger.booking_id != null),
    )
  )
    throw new GroupFinanceRequestError({
      status: 409,
      code: "GROUP_REPORT_LEGACY_BOOKING_REVIEW",
      message:
        "Hay pasajeros grupales vinculados a reservas habituales. Revisá esos vínculos antes de combinar sus importes para evitar duplicarlos.",
    });
  const ids = groups.map((group) => group.id_travel_group);
  const where = { id_agency: args.agencyId, travel_group_id: { in: ids } };
  const [assignments, receipts, payments, dues] = await Promise.all([
    prisma.travelGroupClientPayment.findMany({
      where,
      orderBy: { id_travel_group_client_payment: "asc" },
    }),
    prisma.travelGroupReceipt.findMany({ where }),
    prisma.travelGroupOperatorPayment.findMany({
      where: {
        ...where,
        ...(args.operatorId ? { operator_id: args.operatorId } : {}),
      },
    }),
    prisma.travelGroupOperatorDue.findMany({
      where: {
        ...where,
        ...(args.operatorId ? { operator_id: args.operatorId } : {}),
      },
    }),
  ]);
  const assignmentsByPassenger = indexRows(
    assignments,
    (row) => row.travel_group_passenger_id,
  );
  const receiptsByGroup = indexRows(receipts, (row) => row.travel_group_id);
  const paymentsByGroup = indexRows(payments, (row) => row.travel_group_id);
  const duesByGroup = indexRows(dues, (row) => row.travel_group_id);
  const within = (date: Date | null) => {
    const key = toDateKeyInBuenosAiresLegacySafe(date);
    return (
      !!key && (!args.from || key >= args.from) && (!args.to || key <= args.to)
    );
  };
  const items = groups
    .map((group) => {
      const selectedDepartures = new Set(
        group.departures
          .filter((d) => within(d.departure_date))
          .map((d) => d.id_travel_group_departure),
      );
      const inScope = (departureId: number | null) =>
        args.dateMode === "creation" ||
        (!gte && !lte) ||
        (departureId == null
          ? within(group.start_date)
          : selectedDepartures.has(departureId));
      const totals = new Map<string, GroupReportMoney>();
      const balances = createPassengerBalances();
      const add = (
        currency: string,
        field: Exclude<keyof GroupReportMoney, "currency">,
        value: number,
      ) => {
        const code = normalizeCurrencyCode(currency);
        const row = totals.get(code) ?? {
          currency: code,
          sale: 0,
          paid: 0,
          balance: 0,
          operatorCollected: 0,
          operatorPaid: 0,
          operatorDue: 0,
        };
        row[field] = Math.round(((row[field] ?? 0) + value) * 100) / 100;
        totals.set(code, row);
      };
      for (const passenger of group.passengers.filter((p) =>
        inScope(p.travel_group_departure_id),
      )) {
        const sale = groupPassengerReportAmounts(
          passenger.metadata,
          (
            assignmentsByPassenger.get(passenger.id_travel_group_passenger) ??
            []
          ).filter((a) => a.travel_group_id === group.id_travel_group),
          [],
        ).sale;
        for (const [currency, amount] of Object.entries(sale)) {
          balances.add(
            passenger.id_travel_group_passenger,
            currency,
            amount,
            0,
          );
          add(currency, "sale", amount);
        }
      }
      for (const receipt of (
        receiptsByGroup.get(group.id_travel_group) ?? []
      ).filter((r) => inScope(r.travel_group_departure_id))) {
        const paid: Record<string, number> = {};
        addGroupReceiptToPaidByCurrency(paid, {
          ...receipt,
          payments: readGroupReceiptPaymentsFromMetadata(receipt.metadata),
        });
        for (const [currency, amount] of Object.entries(paid)) {
          balances.add(receipt.travel_group_passenger_id, currency, 0, amount);
          add(currency, "paid", amount);
        }
      }
      for (const payment of (
        paymentsByGroup.get(group.id_travel_group) ?? []
      ).filter((p) => inScope(p.travel_group_departure_id)))
        for (const line of groupOperatorCashLines(payment))
          add(line.currency, "operatorPaid", line.amount);
      for (const due of (duesByGroup.get(group.id_travel_group) ?? []).filter(
        (d) => inScope(d.travel_group_departure_id),
      ))
        if (groupOperatorDueStatus(due.status) === "pending")
          add(due.currency, "operatorDue", Number(due.amount));
      const money = [...totals.values()]
        .map((row) => ({
          ...row,
          balance: Math.round(((row.sale ?? 0) - (row.paid ?? 0)) * 100) / 100,
          ...balances.totals(row.currency),
        }))
        .filter(
          (row) =>
            args.context !== "earnings" ||
            args.minPaidPct <= 0 ||
            ((row.sale ?? 0) > 0 &&
              (row.paid ?? 0) / row.sale! >= args.minPaidPct),
        );
      return {
        ...groupInfo(group),
        money,
      };
    })
    .filter((row) => row.money.length > 0);
  return {
    items,
    nextCursor,
  };
}
