import type { CommissionBasis } from "@/types/commission";

function toFiniteNumber(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export type CommissionAmounts = {
  sale: number;
  cost: number;
  margin: number;
};

export function selectCommissionBase(
  basis: CommissionBasis,
  amounts: CommissionAmounts,
): number {
  if (basis === "SALE") return amounts.sale;
  if (basis === "COST") return amounts.cost;
  return amounts.margin;
}

export function calculateBookingCommissionAmounts(args: {
  sale: unknown;
  cost?: unknown;
  taxes?: unknown;
  fee?: unknown;
  adjustments?: unknown;
  grossIncomeTax?: unknown;
}): CommissionAmounts {
  const sale = toFiniteNumber(args.sale);
  const cost = toFiniteNumber(args.cost);
  return {
    sale,
    cost,
    margin:
      sale -
      cost -
      toFiniteNumber(args.taxes) -
      toFiniteNumber(args.fee) -
      toFiniteNumber(args.adjustments) -
      toFiniteNumber(args.grossIncomeTax),
  };
}

export function calculateServiceCommissionAmounts(
  service: {
    sale_price: unknown;
    cost_price?: unknown;
    totalCommissionWithoutVAT?: unknown;
    transfer_fee_amount?: unknown;
    transfer_fee_pct?: unknown;
    extra_costs_amount?: unknown;
    extra_taxes_amount?: unknown;
  },
  agencyFeePct: number,
): CommissionAmounts {
  const sale = toFiniteNumber(service.sale_price);
  const pct = Number(service.transfer_fee_pct ?? agencyFeePct);
  const fee =
    service.transfer_fee_amount ?? sale * (Number.isFinite(pct) ? pct : 0.024);

  return {
    sale,
    cost: toFiniteNumber(service.cost_price),
    margin:
      toFiniteNumber(service.totalCommissionWithoutVAT) -
      toFiniteNumber(fee) -
      toFiniteNumber(service.extra_costs_amount) -
      toFiniteNumber(service.extra_taxes_amount),
  };
}

export function calculateAgencyShare(args: {
  margin: unknown;
  sellerCommission?: unknown;
  leaderCommission?: unknown;
}): number {
  return (
    toFiniteNumber(args.margin) -
    toFiniteNumber(args.sellerCommission) -
    toFiniteNumber(args.leaderCommission)
  );
}

export function calculateCommissionVatTotal(args: {
  vatOnCommission21?: unknown;
  vatOnCommission10_5?: unknown;
}): number {
  return (
    toFiniteNumber(args.vatOnCommission21) +
    toFiniteNumber(args.vatOnCommission10_5)
  );
}
