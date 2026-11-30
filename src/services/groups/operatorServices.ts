import type { Prisma } from "@prisma/client";
import { normalizeCurrencyCode } from "@/lib/groups/currency";
import {
  decodeInventoryServiceId,
  encodeInventoryServiceId,
  readInventoryCost,
  resolveInventoryOperator,
} from "@/lib/groups/inventoryServiceRefs";
import type { GroupOperatorServiceDetail } from "@/lib/groups/operatorDetailTypes";

export type GroupOperatorServiceSource = Omit<
  GroupOperatorServiceDetail,
  "paid" | "pendingDues" | "paidForCost" | "costBalance" | "inScope"
> & { operatorId: number | null };

type ScopedService = { groupId: number; service: GroupOperatorServiceSource };

export function parseGroupOperatorReference(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    !(typeof value === "string" && /^\d+$/.test(value.trim()))
  )
    return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}

function knownCurrency(value: string | null) {
  return value?.trim() ? normalizeCurrencyCode(value) : null;
}

export function resolveGroupOperatorServiceReference(
  services: ReadonlyMap<number, GroupOperatorServiceSource>,
  value: unknown,
  departureId: number | null,
): GroupOperatorServiceSource | null {
  const ref = parseGroupOperatorReference(value);
  const service = ref == null ? undefined : services.get(ref);
  // Services assigned to the group can be used by its individual departures.
  return service &&
    (service.departureId == null || service.departureId === departureId)
    ? service
    : null;
}

export async function loadGroupOperatorServices(
  db: Pick<Prisma.TransactionClient, "travelGroupInventory" | "booking">,
  agencyId: number,
  groupIds: number[],
  serviceRef?: number,
): Promise<ScopedService[]> {
  if (!groupIds.length) return [];
  const inventoryId =
    serviceRef == null ? null : decodeInventoryServiceId(serviceRef);
  const groupIdSet = new Set(groupIds);
  const passengerLink = {
    id_agency: agencyId,
    travel_group_id: { in: groupIds },
  };
  const [inventory, bookings] = await Promise.all([
    serviceRef != null && inventoryId == null
      ? []
      : db.travelGroupInventory.findMany({
          where: {
            id_agency: agencyId,
            travel_group_id: { in: groupIds },
            ...(inventoryId == null
              ? {}
              : { id_travel_group_inventory: inventoryId }),
          },
          select: {
            id_travel_group_inventory: true,
            agency_travel_group_inventory_id: true,
            travel_group_id: true,
            travel_group_departure_id: true,
            inventory_type: true,
            service_type: true,
            label: true,
            total_qty: true,
            unit_cost: true,
            currency: true,
            note: true,
          },
        }),
    inventoryId != null
      ? []
      : db.booking.findMany({
          where: {
            id_agency: agencyId,
            OR: [
              { travel_group_id: { in: groupIds } },
              {
                travel_group_id: null,
                travelGroupPassengers: { some: passengerLink },
              },
            ],
            ...(serviceRef == null
              ? {}
              : {
                  services: {
                    some: { id_service: serviceRef, id_agency: agencyId },
                  },
                }),
          },
          select: {
            id_booking: true,
            travel_group_id: true,
            travel_group_departure_id: true,
            travelGroupPassengers: {
              where: { id_agency: agencyId },
              select: {
                travel_group_id: true,
                travel_group_departure_id: true,
              },
            },
            services: {
              where: {
                id_agency: agencyId,
                ...(serviceRef == null ? {} : { id_service: serviceRef }),
              },
              select: {
                id_service: true,
                agency_service_id: true,
                id_operator: true,
                type: true,
                description: true,
                currency: true,
                cost_price: true,
              },
            },
          },
        }),
  ]);

  const sources: ScopedService[] = inventory.map((row) => {
    const cost = readInventoryCost(row);
    return {
      groupId: row.travel_group_id,
      service: {
        id: encodeInventoryServiceId(row.id_travel_group_inventory),
        recordId: row.id_travel_group_inventory,
        number: row.agency_travel_group_inventory_id,
        source: "inventory",
        departureId: row.travel_group_departure_id,
        bookingId: null,
        operatorId: resolveInventoryOperator(row.note),
        name: row.label,
        type: row.service_type || row.inventory_type,
        quantity: row.total_qty,
        unitCost: cost.unitCost,
        cost: cost.total,
        currency: knownCurrency(row.currency),
        costSource: cost.source,
      },
    };
  });
  for (const booking of bookings) {
    const legacyGroups = new Set(
      booking.travelGroupPassengers.map((row) => row.travel_group_id),
    );
    const [legacyGroup] = legacyGroups;
    const groupId =
      booking.travel_group_id ?? (legacyGroups.size === 1 ? legacyGroup : null);
    if (groupId == null || !groupIdSet.has(groupId)) continue;
    const legacyDepartures = new Set(
      booking.travelGroupPassengers
        .filter((row) => row.travel_group_id === groupId)
        .map((row) => row.travel_group_departure_id),
    );
    const [legacyDeparture] = legacyDepartures;
    const departureId =
      booking.travel_group_id != null
        ? booking.travel_group_departure_id
        : legacyDepartures.size === 1
          ? legacyDeparture
          : null;
    for (const row of booking.services) {
      const cost = Number.isFinite(row.cost_price)
        ? Number(row.cost_price.toFixed(2))
        : null;
      sources.push({
        groupId,
        service: {
          id: row.id_service,
          recordId: row.id_service,
          number: row.agency_service_id,
          source: "booking_service",
          departureId,
          bookingId: booking.id_booking,
          operatorId: row.id_operator,
          name: row.description,
          type: row.type,
          quantity: null,
          unitCost: null,
          cost,
          currency: knownCurrency(row.currency),
          costSource: cost == null ? null : "booking_cost",
        },
      });
    }
  }
  return sources;
}
