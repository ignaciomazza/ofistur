import { createHash } from "node:crypto";
import prisma from "@/lib/prisma";
import {
  encodeInventoryServiceId,
  type InventoryContextServiceRow,
} from "@/lib/groups/inventoryServiceRefs";
import { readPassengerSaleConfig } from "@/lib/groups/passengerSaleTotals";
import {
  resolveInventoryTax,
  type InventoryInvoiceTax,
} from "@/lib/groups/inventoryInvoiceTax";

// Same source for the preview and the final read immediately before issuance.
// Only a server recomputation can authorize automatic group inventory amounts.
export async function inventoryTaxPreview(
  agencyId: number,
  passenger: { id_travel_group_passenger: number; metadata: unknown },
  inventories: InventoryContextServiceRow[],
  assignments: {
    service_ref: string | null;
    amount: unknown;
    currency: string | null;
  }[],
) {
  const results = new Map<number, InventoryInvoiceTax>();
  if (!assignments.length) return results;
  const [config, priorItems] = await Promise.all([
    prisma.serviceCalcConfig.findUnique({
      where: { id_agency: agencyId },
      select: { billing_breakdown_mode: true },
    }),
    prisma.invoiceItem.findMany({
      where: {
        invoice: {
          id_agency: agencyId,
          travel_group_passenger_id: passenger.id_travel_group_passenger,
        },
        group_service_ref: {
          in: inventories.map((row) =>
            encodeInventoryServiceId(row.id_travel_group_inventory),
          ),
        },
      },
      select: { group_service_ref: true },
    }),
  ]);
  const billed = new Set(priorItems.map((item) => item.group_service_ref));
  const mode = config?.billing_breakdown_mode ?? "auto";
  const { useSaleTotalOverride } = readPassengerSaleConfig(passenger.metadata);
  const byRef = new Map<number, (typeof assignments)[number] | null>();
  for (const assignment of assignments) {
    const ref = Number(assignment.service_ref);
    byRef.set(ref, byRef.has(ref) ? null : assignment);
  }
  for (const row of inventories) {
    const ref = encodeInventoryServiceId(row.id_travel_group_inventory);
    const assignment = byRef.get(ref);
    if (assignment === undefined) continue;
    if (billed.has(ref)) {
      results.set(ref, {
        reason:
          "Ya hay una factura para este servicio. Revisá el importe pendiente y las notas de crédito antes de volver a facturar.",
      });
      continue;
    }
    if (!assignment) {
      results.set(ref, {
        reason: "Hay más de una asignación activa para este servicio.",
      });
      continue;
    }
    const result = resolveInventoryTax(
      row,
      assignment,
      mode,
      useSaleTotalOverride,
    );
    if (result.error !== undefined) {
      results.set(ref, { reason: result.error });
      continue;
    }
    const revision = createHash("sha256")
      .update(
        JSON.stringify([
          agencyId,
          passenger.id_travel_group_passenger,
          ref,
          row.currency,
          Number(assignment.amount),
          result,
        ]),
      )
      .digest("hex");
    results.set(ref, { fields: result.fields, revision });
  }
  return results;
}
