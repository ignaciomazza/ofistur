import type { Prisma } from "@prisma/client";
import { isGroupServiceAssignment } from "@/lib/groups/clientPaymentRecordType";
import {
  decodeInventoryServiceId,
  encodeInventoryServiceId,
  resolveInventoryOperator,
} from "@/lib/groups/inventoryServiceRefs";
import { addGroupReceiptToPaidByCurrency } from "@/lib/groups/groupReceiptDebtValidation";
import { GroupFinanceRequestError } from "@/lib/groups/groupFinanceMutationGuards";
import {
  validateGroupReceiptServiceAllocations,
  type GroupReceiptServiceAllocation,
} from "@/lib/groups/receiptServiceAllocations";
import type { ServiceAllocationReceiptBudget } from "@/utils/receipts/serviceAllocationBudget";

export async function resolveGroupReceiptServiceAllocations(
  tx: Prisma.TransactionClient,
  args: {
    agencyId: number;
    groupId: number;
    passengerId: number;
    selectedServiceIds: number[];
    raw: unknown;
    receipt: ServiceAllocationReceiptBudget;
    previous?: GroupReceiptServiceAllocation[];
  },
): Promise<GroupReceiptServiceAllocation[]> {
  if (Array.isArray(args.raw) && args.raw.length === 0) return [];
  const passenger = await tx.travelGroupPassenger.findFirst({
    where: {
      id_agency: args.agencyId,
      travel_group_id: args.groupId,
      id_travel_group_passenger: args.passengerId,
    },
    select: { booking_id: true, travel_group_departure_id: true },
  });
  const assignments = await tx.travelGroupClientPayment.findMany({
    where: {
      id_agency: args.agencyId,
      travel_group_id: args.groupId,
      travel_group_passenger_id: args.passengerId,
      status: { not: "CANCELADA" },
    },
    select: {
      service_ref: true,
      currency: true,
      concept: true,
      status_reason: true,
      metadata: true,
    },
  });
  const assigned = new Map(
    assignments
      .filter(isGroupServiceAssignment)
      .map((row) => [Number(row.service_ref), row]),
  );
  const inventoryIds = args.selectedServiceIds
    .map(decodeInventoryServiceId)
    .filter((id): id is number => id != null);
  const [inventory, regular] = await Promise.all([
    tx.travelGroupInventory.findMany({
      where: {
        id_agency: args.agencyId,
        travel_group_id: args.groupId,
        id_travel_group_inventory: { in: inventoryIds },
        OR: [
          { travel_group_departure_id: null },
          ...(passenger?.travel_group_departure_id
            ? [
                {
                  travel_group_departure_id:
                    passenger.travel_group_departure_id,
                },
              ]
            : []),
        ],
      },
      select: { id_travel_group_inventory: true, note: true },
    }),
    passenger?.booking_id
      ? tx.service.findMany({
          where: {
            id_agency: args.agencyId,
            booking_id: passenger.booking_id,
            id_service: {
              in: args.selectedServiceIds.filter(
                (id) => decodeInventoryServiceId(id) == null,
              ),
            },
          },
          select: { id_service: true, currency: true, id_operator: true },
        })
      : Promise.resolve([]),
  ]);
  const services = [
    ...inventory
      .filter((row) =>
        assigned.has(encodeInventoryServiceId(row.id_travel_group_inventory)),
      )
      .map((row) => ({
        id: encodeInventoryServiceId(row.id_travel_group_inventory),
        currency: assigned.get(
          encodeInventoryServiceId(row.id_travel_group_inventory),
        )!.currency,
        operatorId: resolveInventoryOperator(row.note),
      })),
    ...regular.map((row) => ({
      id: row.id_service,
      currency: row.currency,
      operatorId: row.id_operator,
    })),
  ];
  const operators = await tx.operator.findMany({
    where: {
      id_agency: args.agencyId,
      id_operator: {
        in: services.flatMap((s) => (s.operatorId ? [s.operatorId] : [])),
      },
    },
    select: { id_operator: true },
  });
  const validOperators = new Set(operators.map((row) => row.id_operator));
  const previous = new Map(
    (args.previous || []).map((line) => [line.service_id, line]),
  );
  const credited: Record<string, number> = {};
  addGroupReceiptToPaidByCurrency(credited, {
    ...args.receipt,
    service_refs: [],
    payment_fee_amount: args.receipt.payment_fee_amount ?? 0,
    base_amount: args.receipt.base_amount ?? null,
    base_currency: args.receipt.base_currency ?? null,
  });
  try {
    return validateGroupReceiptServiceAllocations({
      ...args,
      creditedByCurrency: credited,
      services: services.map((service) => ({
        ...service,
        // Keep the service/operator snapshot when editing an adjusted receipt.
        currency:
          previous.get(service.id)?.service_currency ?? service.currency,
        operatorId: previous.has(service.id)
          ? previous.get(service.id)!.operator_id
          : service.operatorId && validOperators.has(service.operatorId)
            ? service.operatorId
            : null,
      })),
    });
  } catch (error) {
    throw new GroupFinanceRequestError({
      status: 400,
      code: "GROUP_FINANCE_SERVICE_ALLOCATIONS_INVALID",
      message:
        error instanceof Error
          ? error.message
          : "El ajuste por servicio es inválido.",
    });
  }
}
