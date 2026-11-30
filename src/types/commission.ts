export const COMMISSION_BASIS_LABELS = {
  PROFIT: "Ganancia neta",
  SALE: "Importe de venta",
  COST: "Costo del servicio",
} as const;

export type CommissionBasis = keyof typeof COMMISSION_BASIS_LABELS;

export function isCommissionBasis(value: unknown): value is CommissionBasis {
  return value === "PROFIT" || value === "SALE" || value === "COST";
}

export type CommissionScope = {
  sellerPct?: number | null;
  leaders?: Record<string, number>;
};

export type CommissionOverrides = {
  booking?: CommissionScope;
  currency?: Record<string, CommissionScope>;
  service?: Record<string, CommissionScope>;
};

export type CommissionLeader = {
  userId: number;
  pct: number;
  name?: string;
};

export type CommissionRule = {
  basis: CommissionBasis;
  sellerPct: number;
  leaders: CommissionLeader[];
};
