import type { ReceiptServiceAllocationLine } from "@/types/receipts";
import { normalizeCurrencyCode } from "@/lib/groups/currency";
import {
  buildServiceAllocationAvailabilityByCurrency,
  type ServiceAllocationReceiptBudget,
} from "@/utils/receipts/serviceAllocationBudget";

export type GroupReceiptServiceAllocation = ReceiptServiceAllocationLine & {
  service_currency: string;
  payment_currency: string;
  operator_id: number | null;
};
type AllocationService = {
  id: number;
  currency: string;
  operatorId: number | null;
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const round = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;

// Absence is historical/unallocated. Never infer a split from service_refs.
export function readGroupReceiptServiceAllocations(
  metadata: unknown,
): GroupReceiptServiceAllocation[] {
  if (
    !record(metadata) ||
    metadata.service_allocations_version !== 1 ||
    !Array.isArray(metadata.service_allocations)
  )
    return [];
  return metadata.service_allocations.filter(
    (line): line is GroupReceiptServiceAllocation =>
      record(line) &&
      Number.isSafeInteger(line.service_id) &&
      Number(line.service_id) > 0 &&
      typeof line.amount_service === "number" &&
      Number.isFinite(line.amount_service) &&
      line.amount_service > 0 &&
      typeof line.service_currency === "string" &&
      typeof line.payment_currency === "string" &&
      (line.operator_id === null ||
        (Number.isSafeInteger(line.operator_id) &&
          Number(line.operator_id) > 0)),
  );
}

export function validateGroupReceiptServiceAllocations(args: {
  raw: unknown;
  selectedServiceIds: number[];
  services: AllocationService[];
  receipt: ServiceAllocationReceiptBudget;
  creditedByCurrency: Record<string, number>;
}): GroupReceiptServiceAllocation[] {
  if (!Array.isArray(args.raw))
    throw new Error("El ajuste por servicio debe ser una lista de importes.");
  const services = new Map(args.services.map((s) => [s.id, s]));
  const selected = new Set(args.selectedServiceIds);
  const seen = new Set<number>();
  const byPayment: Record<string, number> = {};
  const byService: Record<string, number> = {};
  const lines: GroupReceiptServiceAllocation[] = [];
  for (const raw of args.raw) {
    if (
      !record(raw) ||
      !Number.isSafeInteger(raw.service_id) ||
      Number(raw.service_id) <= 0
    )
      throw new Error("El servicio del ajuste es inválido.");
    const id = Number(raw.service_id);
    if (seen.has(id))
      throw new Error("No podés repetir servicios en el ajuste.");
    seen.add(id);
    const service = services.get(id);
    if (!service || !selected.has(id))
      throw new Error(
        "El ajuste solo puede incluir servicios del pasajero aplicados al recibo.",
      );
    const amount = round(Number(raw.amount_service));
    if (!Number.isFinite(amount) || amount <= 0)
      throw new Error("Los montos por servicio deben ser mayores a cero.");
    const currency = normalizeCurrencyCode(service.currency);
    if (
      raw.service_currency &&
      normalizeCurrencyCode(raw.service_currency) !== currency
    )
      throw new Error(
        "La moneda del ajuste no coincide con la moneda del servicio.",
      );
    const paymentCurrency = normalizeCurrencyCode(
      raw.payment_currency || currency,
    );
    const cross = currency !== paymentCurrency;
    const paymentAmount = cross ? round(Number(raw.amount_payment)) : amount;
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0)
      throw new Error(
        "Completá el contravalor cuando la moneda de cobro difiere de la del servicio.",
      );
    byPayment[paymentCurrency] = round(
      (byPayment[paymentCurrency] || 0) + paymentAmount,
    );
    byService[currency] = round((byService[currency] || 0) + amount);
    lines.push({
      service_id: id,
      amount_service: amount,
      service_currency: currency,
      payment_currency: paymentCurrency,
      operator_id: service.operatorId,
      ...(cross
        ? { amount_payment: paymentAmount, fx_rate: paymentAmount / amount }
        : {}),
    });
  }
  const available = buildServiceAllocationAvailabilityByCurrency(args.receipt);
  for (const [currency, amount] of Object.entries(byPayment))
    if (amount - (available[currency] || 0) > 0.01)
      throw new Error(
        `Los montos por servicio exceden el monto disponible en ${currency}.`,
      );
  // Group debt keeps its established currency/conversion. A manual attribution
  // cannot credit more service currency than the receipt credited to the passenger.
  for (const [currency, amount] of Object.entries(byService))
    if (amount - (args.creditedByCurrency[currency] || 0) > 0.01)
      throw new Error(
        `Los montos por servicio exceden el cobro acreditado en ${currency}. Revisá la conversión general.`,
      );
  return lines;
}
