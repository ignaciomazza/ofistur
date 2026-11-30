// Same budget rules used by the ordinary receipt adjustment.
const normalizeCurrency = (value: unknown): string => {
  const code = String(value ?? "")
    .trim()
    .toUpperCase();
  if (!code) return "ARS";
  if (["US$", "U$S", "U$D", "DOL"].includes(code)) return "USD";
  if (["$", "AR$"].includes(code)) return "ARS";
  return code;
};
const DEBT_TOLERANCE = 0.01;
const toNum = (value: unknown) => Number(value ?? 0);
const round2 = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;
export type ServiceAllocationReceiptBudget = {
  amount: unknown;
  amount_currency: string;
  payment_fee_amount?: unknown;
  base_amount?: unknown;
  base_currency?: string | null;
  payments?: Array<{
    amount: unknown;
    payment_currency?: string | null;
    fee_amount?: unknown;
  }>;
};
export function buildServiceAllocationAvailabilityByCurrency(
  receipt: ServiceAllocationReceiptBudget,
): Record<string, number> {
  const out: Record<string, number> = {};
  const amountCurrency = normalizeCurrency(receipt.amount_currency || "ARS");
  const parsedFee = toNum(receipt.payment_fee_amount ?? 0);
  const parsedBase = toNum(receipt.base_amount ?? 0);
  const feeValue = Number.isFinite(parsedFee) ? parsedFee : 0;
  const baseValue = Number.isFinite(parsedBase) ? parsedBase : 0;
  const baseCurrency = receipt.base_currency
    ? normalizeCurrency(receipt.base_currency)
    : null;
  const paymentLines = Array.isArray(receipt.payments) ? receipt.payments : [];

  if (paymentLines.length > 0) {
    let lineFeeTotal = 0;
    for (const line of paymentLines) {
      const lineCurrency = normalizeCurrency(
        line?.payment_currency || amountCurrency,
      );
      const lineAmount = toNum(line?.amount ?? 0);
      const lineFee = toNum(line?.fee_amount ?? 0);
      lineFeeTotal += lineFee;
      const credited = lineAmount + lineFee;
      if (Math.abs(credited) <= DEBT_TOLERANCE) continue;
      out[lineCurrency] = round2((out[lineCurrency] || 0) + credited);
    }

    const feeRemainder = feeValue - lineFeeTotal;
    if (Math.abs(feeRemainder) > DEBT_TOLERANCE) {
      out[amountCurrency] = round2((out[amountCurrency] || 0) + feeRemainder);
    }

    // Si no hay pagos directos en moneda base, usar la conversión base como respaldo.
    if (baseCurrency && Math.abs(baseValue) > DEBT_TOLERANCE) {
      const hasDirectBaseCurrency =
        Math.abs(out[baseCurrency] || 0) > DEBT_TOLERANCE;
      if (!hasDirectBaseCurrency) {
        const feeInBaseFromLines = paymentLines.reduce((sum, line) => {
          const lineCurrency = normalizeCurrency(
            line?.payment_currency || amountCurrency,
          );
          if (lineCurrency !== baseCurrency) return sum;
          return sum + toNum(line?.fee_amount ?? 0);
        }, 0);
        const feeInBaseWithRemainder =
          feeInBaseFromLines +
          (Math.abs(feeRemainder) > DEBT_TOLERANCE &&
          amountCurrency === baseCurrency
            ? feeRemainder
            : 0);
        const converted = baseValue + feeInBaseWithRemainder;
        if (Math.abs(converted) > DEBT_TOLERANCE) {
          out[baseCurrency] = round2(
            Math.max(out[baseCurrency] || 0, converted),
          );
        }
      }
    }

    return out;
  }

  if (baseCurrency && Math.abs(baseValue) > DEBT_TOLERANCE) {
    const feeInBase = amountCurrency === baseCurrency ? feeValue : 0;
    const credited = baseValue + feeInBase;
    if (Math.abs(credited) > DEBT_TOLERANCE) {
      out[baseCurrency] = round2((out[baseCurrency] || 0) + credited);
    }
    return out;
  }

  const parsedAmount = toNum(receipt.amount ?? 0);
  const amountValue = Number.isFinite(parsedAmount) ? parsedAmount : 0;
  const credited = amountValue + feeValue;
  if (Math.abs(credited) > DEBT_TOLERANCE) {
    out[amountCurrency] = round2((out[amountCurrency] || 0) + credited);
  }
  return out;
}
