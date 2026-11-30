import type { Prisma } from "@prisma/client";
import {
  endOfDayUtcFromDateKeyInBuenosAires,
  startOfDayUtcFromDateKeyInBuenosAires,
} from "@/lib/buenosAiresDate";
import { isGroupServiceAssignment } from "@/lib/groups/clientPaymentRecordType";
import { addGroupReceiptToPaidByCurrency } from "@/lib/groups/groupReceiptDebtValidation";
import { readGroupReceiptPaymentsFromMetadata } from "@/lib/groups/groupReceiptMetadata";
import { readPassengerSaleConfig } from "@/lib/groups/passengerSaleTotals";
import { normalizeCurrencyCode } from "@/lib/groups/currency";

// Creation reports deliberately use the group's creation, never passenger signup.
export function groupPassengerReportDateWhere(
  mode: string,
  from: string,
  to: string,
): Prisma.TravelGroupPassengerWhereInput {
  const gte = from ? startOfDayUtcFromDateKeyInBuenosAires(from) : null;
  const lte = to ? endOfDayUtcFromDateKeyInBuenosAires(to) : null;
  if (!gte && !lte) return {};
  const range = { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) };
  return mode === "creation"
    ? { travelGroup: { created_at: range } }
    : {
        OR: [
          { travelGroupDeparture: { departure_date: range } },
          {
            travel_group_departure_id: null,
            travelGroup: { start_date: range },
          },
        ],
      };
}

type Assignment = {
  service_ref: string | null;
  amount: unknown;
  currency: string;
  concept: string | null;
  status_reason?: string | null;
  metadata: unknown;
  status: string;
};
type Receipt = {
  amount: unknown;
  amount_currency: string;
  payment_fee_amount: unknown;
  base_amount: unknown;
  base_currency: string | null;
  metadata: unknown;
};
export function groupPassengerReportAmounts(
  metadata: unknown,
  rows: Assignment[],
  receipts: Receipt[],
) {
  const sale: Record<string, number> = {};
  const paid: Record<string, number> = {};
  const seen = new Set<string>();
  for (const row of rows) {
    if (
      row.status === "CANCELADA" ||
      !isGroupServiceAssignment(row) ||
      !row.service_ref ||
      seen.has(row.service_ref)
    )
      continue;
    seen.add(row.service_ref);
    const currency = normalizeCurrencyCode(row.currency);
    sale[currency] = (sale[currency] ?? 0) + Number(row.amount);
  }
  const override = readPassengerSaleConfig(metadata);
  if (override.useSaleTotalOverride) {
    for (const key of Object.keys(sale)) delete sale[key];
    for (const [currency, amount] of Object.entries(override.saleTotals))
      sale[normalizeCurrencyCode(currency)] = amount;
  }
  // Receipts are attributed to the passenger whose debt the existing collection
  // circuit settles. Additional recipient names never duplicate a cash movement.
  for (const receipt of receipts)
    addGroupReceiptToPaidByCurrency(paid, {
      ...receipt,
      service_refs: null,
      payments: readGroupReceiptPaymentsFromMetadata(receipt.metadata),
    });
  const debt: Record<string, number> = {};
  for (const currency of new Set([...Object.keys(sale), ...Object.keys(paid)]))
    debt[currency] =
      Math.round(((sale[currency] ?? 0) - (paid[currency] ?? 0)) * 100) / 100;
  return { sale, paid, debt };
}
