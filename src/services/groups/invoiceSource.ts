import prisma from "@/lib/prisma";
import { inventoryTaxPreview } from "./inventoryInvoiceTax";
import type { GroupFinanceContext } from "@/lib/groups/financeShared";
import { GroupFinanceRequestError } from "@/lib/groups/groupFinanceMutationGuards";
import {
  decodeInventoryServiceId,
  encodeInventoryServiceId,
  mapInventoryToServiceLike,
} from "@/lib/groups/inventoryServiceRefs";
import { isGroupServiceAssignment } from "@/lib/groups/clientPaymentRecordType";
import { normalizeCurrencyCode } from "@/lib/groups/currency";
import type { GroupInvoiceSource, ServiceDetail } from "@/services/invoices";

const fail = (
  message: string,
  code = "GROUP_BILLING_SOURCE_INVALID",
): never => {
  throw new GroupFinanceRequestError({ status: 409, code, message });
};

export async function resolveGroupInvoiceSource(
  ctx: GroupFinanceContext,
  passengerId: number,
  requestedIds: number[],
  automatic?: { revisions: unknown },
): Promise<GroupInvoiceSource> {
  const passenger = await prisma.travelGroupPassenger.findFirst({
    where: {
      id_agency: ctx.auth.id_agency,
      travel_group_id: ctx.group.id_travel_group,
      id_travel_group_passenger: passengerId,
    },
    include: {
      travelGroupDeparture: true,
      travelGroup: { select: { start_date: true, end_date: true } },
    },
  });
  if (!passenger?.client_id)
    return fail("El pasajero no tiene una ficha de cliente vinculada.");
  const serviceIds = [...new Set(requestedIds)];
  if (
    !serviceIds.length ||
    serviceIds.some((id) => !Number.isInteger(id) || id <= 0)
  )
    return fail("Seleccioná servicios válidos para facturar.");

  // Old internal entries are historical records, not proof of ARCA authorization.
  // Never automatically reissue them or turn their local number into a fiscal number.
  const internal = await prisma.travelGroupInvoice.count({
    where: {
      id_agency: ctx.auth.id_agency,
      travel_group_id: ctx.group.id_travel_group,
      travel_group_passenger_id: passengerId,
      OR: [
        { service_refs: { hasSome: serviceIds } },
        { service_refs: { isEmpty: true } },
      ],
    },
  });
  if (internal)
    return fail(
      "Hay registros internos previos para estos servicios. Revisá su situación antes de emitir para evitar duplicar un comprobante.",
      "GROUP_BILLING_INTERNAL_HISTORY_REVIEW",
    );

  const inventoryIds = serviceIds
    .map(decodeInventoryServiceId)
    .filter((id): id is number => id != null);
  const regularIds = serviceIds.filter(
    (id) => decodeInventoryServiceId(id) == null,
  );
  if (regularIds.length && !passenger.booking_id)
    return fail(
      "Los servicios seleccionados no pertenecen al contexto del pasajero.",
    );
  const [inventories, assignments, regular] = await Promise.all([
    prisma.travelGroupInventory.findMany({
      where: {
        id_agency: ctx.auth.id_agency,
        travel_group_id: ctx.group.id_travel_group,
        id_travel_group_inventory: { in: inventoryIds },
        ...(passenger.travel_group_departure_id == null
          ? { travel_group_departure_id: null }
          : {
              OR: [
                { travel_group_departure_id: null },
                {
                  travel_group_departure_id:
                    passenger.travel_group_departure_id,
                },
              ],
            }),
      },
      include: { travelGroupDeparture: true },
    }),
    prisma.travelGroupClientPayment.findMany({
      where: {
        id_agency: ctx.auth.id_agency,
        travel_group_id: ctx.group.id_travel_group,
        travel_group_passenger_id: passengerId,
        service_ref: {
          in: inventoryIds.map((id) => String(encodeInventoryServiceId(id))),
        },
        status: { not: "CANCELADA" },
      },
      select: {
        service_ref: true,
        amount: true,
        currency: true,
        concept: true,
        status_reason: true,
        metadata: true,
      },
    }),
    regularIds.length
      ? prisma.service.findMany({
          where: {
            id_agency: ctx.auth.id_agency,
            booking_id: passenger.booking_id!,
            booking: { id_agency: ctx.auth.id_agency, travel_group_id: ctx.group.id_travel_group },
            id_service: { in: regularIds },
          },
        })
      : Promise.resolve([]),
  ]);
  const activeAssignments = assignments.filter(isGroupServiceAssignment);
  const assigned = new Map(
    activeAssignments.map((row) => [Number(row.service_ref), row]),
  );
  const taxes = automatic && inventoryIds.length
    ? await inventoryTaxPreview(ctx.auth.id_agency, passenger, inventories, activeAssignments)
    : null;
  const virtual: ServiceDetail[] = inventories.map((row) => {
    const serviceId = encodeInventoryServiceId(row.id_travel_group_inventory);
    const assignment = assigned.get(serviceId);
    if (!assignment)
      return fail(
        "Hay servicios que no están asignados al pasajero seleccionado.",
      );
    const tax = taxes?.get(serviceId);
    if (taxes && (regularIds.length || !tax || !("revision" in tax) ||
        !automatic?.revisions || typeof automatic.revisions !== "object" ||
        (automatic.revisions as Record<string, unknown>)[serviceId] !== tax.revision)) {
      return fail(
        tax && "reason" in tax ? tax.reason :
          "El desglose de la venta cambió o falta la vista previa. Volvé a abrir la factura y revisá los importes.",
        "GROUP_BILLING_TAX_REVIEW",
      );
    }
    const departure =
      row.travelGroupDeparture?.departure_date ??
      passenger.travelGroupDeparture?.departure_date ??
      passenger.travelGroup.start_date;
    const arrival =
      row.travelGroupDeparture?.return_date ??
      passenger.travelGroupDeparture?.return_date ??
      passenger.travelGroup.end_date ??
      departure;
    if (!departure || !arrival)
      return fail(
        "Completá las fechas del servicio o de la salida antes de facturar.",
      );
    const service = mapInventoryToServiceLike(row, {
      bookingId: 0,
      salePriceOverride: assignment.amount,
      currencyOverride: assignment.currency,
    });
    return {
      id_service: serviceId,
      sale_price: Number(service.sale_price),
      currency: String(service.currency),
      description: String(service.description),
      departure_date: departure,
      return_date: arrival,
      // Keep manual issuance independent of any stored automatic breakdown.
      taxableBase21: 0,
      commission21: 0,
      tax_21: 0,
      vatOnCommission21: 0,
      taxableBase10_5: 0,
      commission10_5: 0,
      tax_105: 0,
      vatOnCommission10_5: 0,
      taxableCardInterest: 0,
      vatOnCardInterest: 0,
      nonComputable: 0,
      exempt: 0,
      ...(tax && "fields" in tax ? tax.fields : {}),
    };
  });
  const details = [
    ...regular.map((row) => ({
      ...row,
      taxableBase21: row.taxableBase21 ?? 0,
      commission21: row.commission21 ?? 0,
      tax_21: row.tax_21 ?? 0,
      vatOnCommission21: row.vatOnCommission21 ?? 0,
      nonComputable: row.nonComputable ?? 0,
      exempt: row.exempt ?? 0,
      taxableBase10_5: row.taxableBase10_5 ?? 0,
      commission10_5: row.commission10_5 ?? 0,
      tax_105: row.tax_105 ?? 0,
      vatOnCommission10_5: row.vatOnCommission10_5 ?? 0,
      taxableCardInterest: row.taxableCardInterest ?? 0,
      vatOnCardInterest: row.vatOnCardInterest ?? 0,
    })),
    ...virtual,
  ];
  if (details.length !== serviceIds.length)
    return fail(
      "No se encontraron todos los servicios en esta grupal y salida.",
    );
  if (new Set(details.map((detail) => normalizeCurrencyCode(detail.currency))).size !== 1 ||
      details.some((detail) => !["ARS", "USD"].includes(normalizeCurrencyCode(detail.currency)))) {
    return fail("Seleccioná servicios de una sola moneda en pesos o dólares.");
  }
  return {
    agencyId: ctx.auth.id_agency,
    groupId: ctx.group.id_travel_group,
    passengerId,
    clientId: passenger.client_id,
    serviceDetails: serviceIds.map(
      (id) => {
        const detail = details.find((row) => row.id_service === id)!;
        return { ...detail, currency: normalizeCurrencyCode(detail.currency) };
      },
    ),
    inventoryServiceIds: virtual.map((row) => row.id_service),
    inventoryTaxVerified: Boolean(taxes && virtual.length === serviceIds.length),
  };
}
