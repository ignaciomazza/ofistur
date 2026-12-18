import {
  calculateBillingBreakdown,
  type CommissionVatMode,
} from "@/lib/calculateBillingBreakdown";
import { normalizeCurrencyCode } from "./currency";
import {
  parseInventoryFinancialMeta,
  type InventoryContextServiceRow,
} from "./inventoryServiceRefs";

// A separate opt-in. Legacy taxable21/taxable105 are estimates of unspecified
// scope and must never become an input to an invoice.
export type InventoryTaxInput = {
  v: 1;
  currency: string;
  quantity: number;
  costTotal: number;
  sale: number;
  vat21: number;
  vat105: number;
  exempt: number;
  other: number;
  commission: CommissionVatMode;
};

const money = (value: number) => Number(value.toFixed(2));
const validMoney = (n: unknown): n is number =>
  typeof n === "number" &&
  Number.isFinite(n) &&
  n >= 0 &&
  Number.isSafeInteger(Math.round(n * 100)) &&
  money(n) === n;

export function readInventoryTaxInput(
  value: unknown,
): InventoryTaxInput | null {
  const t = value as InventoryTaxInput | undefined;
  if (
    t?.v !== 1 ||
    !["ARS", "USD"].includes(t.currency) ||
    !Number.isSafeInteger(t.quantity) ||
    t.quantity < 1 ||
    !["automatic", "vat21", "vat10_5", "exempt", "mixed"].includes(
      t.commission,
    ) ||
    ![t.costTotal, t.sale, t.vat21, t.vat105, t.exempt, t.other].every(
      validMoney,
    )
  )
    return null;
  return t;
}

// Keep the previous note allowance when adding the optional fiscal data.
export function inventoryNoteLimit(note: unknown) {
  if (typeof note !== "string" || note.length <= 1000 || note.length > 1300)
    return 1000;
  const tax = readInventoryTaxInput(
    parseInventoryFinancialMeta(note)?.invoiceTax,
  );
  return tax
    ? 1000 + Math.min(300, JSON.stringify(tax).length + ',"invoiceTax":'.length)
    : 1000;
}

export function calculateInventoryTax(input: InventoryTaxInput) {
  if (!readInventoryTaxInput(input) || !input.sale)
    return {
      error:
        "Revisá la moneda, los cupos, la venta y los importes por pasajero.",
    } as const;
  const cost = money(input.costTotal / input.quantity);
  if (cost > input.sale)
    return {
      error:
        "La venta es menor al costo unitario. Revisá los importes o facturá manualmente.",
    } as const;
  const b = calculateBillingBreakdown({
    importeVenta: input.sale,
    costo: cost,
    montoIva21: input.vat21,
    montoIva10_5: input.vat105,
    montoExento: input.exempt,
    otrosImpuestos: input.other,
    commissionVatMode: input.commission,
    cardInterestIva: 0,
    transferFeePct: 0,
  });
  if (money(b.nonComputable) < 0)
    return {
      error:
        "Las bases, el IVA, el exento y otros impuestos superan el costo por pasajero.",
    } as const;

  // The invoice pipeline rounds each component per recipient. The remaining
  // exempt commission and other taxes follow the reservation voucher calculation.
  const fields = {
    taxableBase21: money(b.taxableBase21),
    commission21: money(b.commission21),
    tax_21: input.vat21,
    vatOnCommission21: money(b.vatOnCommission21),
    taxableBase10_5: money(b.taxableBase10_5),
    commission10_5: money(b.commission10_5),
    tax_105: input.vat105,
    vatOnCommission10_5: money(b.vatOnCommission10_5),
    nonComputable: money(b.nonComputable),
    exempt: input.exempt,
  };
  const base21 = money(fields.taxableBase21 + fields.commission21);
  const base105 = money(fields.taxableBase10_5 + fields.commission10_5);
  const iva21 = money(fields.tax_21 + fields.vatOnCommission21);
  const iva105 = money(fields.tax_105 + fields.vatOnCommission10_5);
  const exempt = money(
    input.sale - base21 - base105 - iva21 - iva105 - fields.nonComputable,
  );
  if (
    !Object.values(fields).every(validMoney) ||
    exempt < input.exempt ||
    Math.abs(money(exempt - input.exempt - input.other - b.commissionExempt)) >
      0.01 ||
    (base21 > 0 && !iva21) ||
    (base105 > 0 && !iva105)
  )
    return {
      error:
        "El desglose redondeado no coincide con la venta. Revisalo o facturá manualmente.",
    } as const;
  return { fields, cost, base21, base105, iva21, iva105, exempt } as const;
}

export type InventoryInvoiceTax =
  | { reason: string }
  | {
      fields: NonNullable<ReturnType<typeof calculateInventoryTax>["fields"]>;
      revision: string;
    };

// Only chooses the default description for the PDF. The actual voucher
// includes both rates independently, including when the commission is exempt.
export function inventoryItemTaxCategory(tax: InventoryInvoiceTax) {
  if (!("fields" in tax)) return undefined;
  const fields = tax.fields;
  if (fields.tax_21 + fields.vatOnCommission21 > 0) return "21" as const;
  if (fields.tax_105 + fields.vatOnCommission10_5 > 0) return "10_5" as const;
  return "EXEMPT" as const;
}

type Inventory = Pick<
  InventoryContextServiceRow,
  "note" | "unit_cost" | "total_qty" | "currency"
>;

// Operational estimates may fall back to cost or to a different price field.
// A confirmed invoice always requires the exact price in the active mode.
export function matchesInventoryTaxReference(
  row: Inventory,
  input: InventoryTaxInput,
) {
  const meta = parseInventoryFinancialMeta(row.note);
  if (
    meta?.v !== 1 ||
    meta.billingMode !== "AUTO" ||
    !row.currency?.trim() ||
    normalizeCurrencyCode(row.currency) !== input.currency ||
    input.quantity !== row.total_qty ||
    input.costTotal !== meta.costTotalPrice ||
    row.unit_cost == null ||
    Number(row.unit_cost) !== money(input.costTotal / input.quantity)
  )
    return false;
  return meta.pricingMode === "VENTA_TOTAL"
    ? meta.saleTotalPrice === money(input.sale * input.quantity)
    : meta.pricingMode === "MANUAL" && meta.saleUnitPrice === input.sale;
}

export function resolveInventoryTax(
  row: Inventory,
  assignment: { amount: unknown; currency: string | null },
  agencyMode: string,
  agreedTotal: boolean,
) {
  if (agencyMode !== "auto")
    return { error: "La agencia usa el desglose manual." } as const;
  if (agreedTotal)
    return {
      error:
        "El pasajero tiene una venta total pactada. Revisá el desglose de ese importe.",
    } as const;
  const meta = parseInventoryFinancialMeta(row.note);
  const input = readInventoryTaxInput(meta?.invoiceTax);
  if (meta?.v !== 1 || meta.billingMode !== "AUTO" || !input)
    return {
      error:
        "Falta confirmar los impuestos por pasajero en la carga del servicio.",
    } as const;
  if (!matchesInventoryTaxReference(row, input))
    return {
      error:
        "Cambió el servicio. Revisá el costo, los cupos, la moneda y la venta antes de usar el desglose.",
    } as const;
  if (
    !assignment.currency?.trim() ||
    normalizeCurrencyCode(assignment.currency) !== input.currency ||
    Number(assignment.amount) !== input.sale
  )
    return {
      error: "La moneda o la venta asignada al pasajero difiere del servicio.",
    } as const;
  return calculateInventoryTax(input);
}
