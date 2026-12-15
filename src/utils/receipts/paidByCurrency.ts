// Prisma.Decimal en el servidor, string o number después del JSON.
type Money = number | string | { toString(): string } | null;
export type ReceiptAmounts = {
  id_receipt?: number;
  credit_added_by_currency?: Record<string, number>;
  credit_excess_by_currency?: Record<string, number>;
  amount?: Money;
  amount_currency?: string | null;
  base_amount?: Money;
  base_currency?: string | null;
  payment_fee_amount?: Money;
  serviceIds?: number[] | null;
  service_allocations?: Array<{
    service_id?: number | string | null;
    amount_service?: Money;
    service_currency?: string | null;
    amount_payment?: Money;
    payment_currency?: string | null;
    fx_rate?: Money;
  }> | null;
  payments?: Array<{
    amount?: Money;
    payment_currency?: string | null;
    fee_amount?: Money;
  }> | null;
};

export const moneyRound = (v: number) =>
  Math.round((v + Number.EPSILON) * 100) / 100;
export const moneyValue = (v?: Money) =>
  Number.isFinite(Number(v)) ? Number(v) : 0;

export function receiptCurrency(raw?: string | null) {
  const code = raw?.trim().toUpperCase();
  if (!code || ["$", "AR$", "PES"].includes(code)) return "ARS";
  if (["US$", "U$S", "U$D", "USD$", "DOL"].includes(code)) return "USD";
  return code;
}

export function addMoney(
  target: Record<string, number>,
  code: string,
  amount: number,
) {
  if (Number.isFinite(amount) && moneyRound(amount) !== 0)
    target[code] = moneyRound((target[code] || 0) + amount);
}

// El encabezado puede sumar monedas distintas. La base sustituye el pago
// convertido. Si hay líneas directas en la base se conservan las otras monedas.
export function extractReceiptPaidByCurrency(
  raw: ReceiptAmounts,
  normalize = receiptCurrency,
): Record<string, number> {
  const out: Record<string, number> = {};
  const currency = normalize(raw.amount_currency || "ARS");
  const base = raw.base_currency ? normalize(raw.base_currency) : null;
  const baseAmount = moneyValue(raw.base_amount);
  const lines = raw.payments || [];
  const fees: Record<string, number> = {};
  let lineFees = 0;
  for (const line of lines) {
    const code = normalize(line.payment_currency || currency);
    const fee = moneyValue(line.fee_amount);
    addMoney(out, code, moneyValue(line.amount) + fee);
    addMoney(fees, code, fee);
    lineFees += fee;
  }
  const directBase = base && !!out[base];
  if (!lines.length) addMoney(out, currency, moneyValue(raw.amount));
  if (raw.payment_fee_amount != null) {
    const remainder = moneyValue(raw.payment_fee_amount) - lineFees;
    addMoney(fees, currency, remainder);
    addMoney(out, currency, remainder);
  }
  if (base && baseAmount) {
    const converted = moneyRound(baseAmount + (fees[base] || 0));
    if (!directBase) return { [base]: converted };
    out[base] = converted;
  }
  return out;
}

// Los montos originales y los acreditados sólo son intercambiables cuando
// hay una conversión explícita. Nunca reconstruir una cotización histórica.
function receiptGrossCredit(receipt: ReceiptAmounts, useAllocations: boolean) {
  const amounts = extractReceiptPaidByCurrency(receipt);
  if (!useAllocations) return amounts;
  const allocations = receipt.service_allocations || [];
  const applied: Record<string, number> = {};
  const converted: Record<string, number> = {};
  const spent: Record<string, number> = {};
  let unknownConversion = false;
  for (const a of allocations) {
    const value = moneyValue(a.amount_service);
    if (!value || !a.service_currency) continue;
    const dst = receiptCurrency(a.service_currency);
    const src = receiptCurrency(a.payment_currency || dst);
    addMoney(applied, dst, value);
    if (src !== dst && moneyValue(a.amount_payment) > 0) {
      addMoney(spent, src, moneyValue(a.amount_payment));
      addMoney(converted, dst, value);
    } else if (!(dst in amounts)) unknownConversion = true;
  }
  if (unknownConversion) return applied;
  // Una base global ya expresa el contravalor del pago.
  if (
    receipt.base_currency &&
    moneyValue(receipt.base_amount) > 0 &&
    !Object.keys(spent).some((c) => c in amounts)
  )
    return amounts;
  for (const [code, value] of Object.entries(spent))
    addMoney(amounts, code, -value);
  for (const [code, value] of Object.entries(converted))
    addMoney(amounts, code, value);
  return amounts;
}

// "Agregar" incrementa la cuenta, "Descontar" sí se aplica al cobro.
// En el historial se usan los asientos, incluso si faltan las líneas antiguas.
export function clientDeposits(
  lines: ReadonlyArray<{
    amount?: Money;
    payment_currency?: string | null;
    client_id?: number | null;
    credit_account_id?: number | null;
    client_credit_mode?: string | null;
  }>,
) {
  const totals: Record<string, number> = {};
  for (const line of lines) {
    if (
      line.client_id &&
      line.credit_account_id &&
      line.client_credit_mode === "CREDIT"
    )
      addMoney(
        totals,
        receiptCurrency(line.payment_currency),
        moneyValue(line.amount),
      );
  }
  return totals;
}

export function transferredToClient(receipt: ReceiptAmounts) {
  const totals = { ...receipt.credit_excess_by_currency };
  for (const [code, value] of Object.entries(
    receipt.credit_added_by_currency ?? {},
  ))
    addMoney(totals, code, value);
  return totals;
}

// “Agregar” está en la moneda de la cuenta. Únicamente una conversión
// con un solo origen da una proporción inequívoca para la base.
export function depositsForApplication(receipt: ReceiptAmounts) {
  const added = receipt.credit_added_by_currency ?? {};
  if (
    !receipt.base_currency ||
    !moneyValue(receipt.base_amount) ||
    !Object.keys(added).length
  )
    return added;
  const base = receiptCurrency(receipt.base_currency);
  const sources: Record<string, number> = {};
  for (const p of receipt.payments ?? [])
    addMoney(
      sources,
      receiptCurrency(p.payment_currency || receipt.amount_currency),
      moneyValue(p.amount),
    );
  if (!receipt.payments?.length)
    addMoney(
      sources,
      receiptCurrency(receipt.amount_currency),
      moneyValue(receipt.amount),
    );
  const [code] = Object.keys(sources);
  if (
    Object.keys(sources).length !== 1 ||
    code === base ||
    !(added[code] > 0) ||
    !(sources[code] > 0)
  )
    return added;
  return {
    [base]: moneyRound(
      moneyValue(receipt.base_amount) *
        Math.min(1, added[code] / sources[code]),
    ),
  };
}

export function reservedForApplication(receipt: ReceiptAmounts) {
  return transferredToClient({
    ...receipt,
    credit_added_by_currency: depositsForApplication(receipt),
  });
}

// El importe de caja se conserva en el comprobante. El excedente registrado
// está en moneda de deuda, por eso se separa después de la conversión.
export function receiptCustomerAmounts(
  receipt: ReceiptAmounts,
  useAllocations: boolean,
) {
  const result = receiptGrossCredit(receipt, useAllocations);
  for (const [code, value] of Object.entries(reservedForApplication(receipt))) {
    const available = result[code] ?? 0;
    if (available > 0 && value > 0)
      result[code] = moneyRound(Math.max(0, available - value));
  }
  return result;
}

export function addReceiptToPaidByCurrency(
  target: Record<string, number>,
  receipt: ReceiptAmounts,
  options?: { selectedServiceIds?: Set<number> },
) {
  for (const [code, amount] of Object.entries(
    receiptCustomerAmounts(receipt, !!options?.selectedServiceIds),
  ))
    addMoney(target, code, amount);
}

// Al achicar un recibo se revierte primero el excedente. Un aumento
// posterior de la venta no mueve automáticamente el dinero del pasajero.
export function appliedAfterEdit(
  candidate: number,
  original: number,
  credited: number,
) {
  const retained = Math.max(
    0,
    moneyRound(credited - Math.max(0, moneyRound(original - candidate))),
  );
  return retained > 0
    ? Math.max(0, moneyRound(candidate - retained))
    : candidate;
}

export function newExcess(payment: number, remaining: number) {
  return Math.max(0, moneyRound(payment - Math.max(0, remaining)));
}
