import { describe, expect, it } from "vitest";
import { calculateBillingBreakdown } from "@/lib/calculateBillingBreakdown";
import {
  calculateInventoryTax,
  inventoryItemTaxCategory,
  resolveInventoryTax,
  inventoryNoteLimit,
  type InventoryTaxInput,
} from "@/lib/groups/inventoryInvoiceTax";
import {
  inventoryTaxDraft,
  previewInventoryTax,
} from "@/components/groups/billing/InventoryTaxFields";

const input: InventoryTaxInput = {
  v: 1,
  quantity: 10,
  currency: "USD",
  costTotal: 605,
  sale: 121,
  vat21: 10.5,
  vat105: 0,
  exempt: 0,
  other: 0,
  commission: "automatic",
};
const note = (meta: Record<string, unknown>) =>
  "[OFI_INV_META]" +
  JSON.stringify({
    v: 1,
    billingMode: "AUTO",
    pricingMode: "MANUAL",
    costTotalPrice: 605,
    saleUnitPrice: 121,
    invoiceTax: input,
    ...meta,
  }) +
  "[/OFI_INV_META] Nota";
const inventory = {
  unit_cost: 60.5,
  total_qty: 10,
  currency: "USD",
  note: note({}),
};
const assignment = { amount: "121.00", currency: "USD" };

describe("shared sale breakdown", () => {
  it("preserves the reservation amounts, interest and transfer fee", () => {
    expect(
      calculateBillingBreakdown({
        importeVenta: 121,
        costo: 60.5,
        montoIva21: 10.5,
        montoIva10_5: 0,
        montoExento: 0,
        otrosImpuestos: 0,
        cardInterestIva: 2.1,
        transferFeePct: 0.024,
        commissionVatMode: "automatic",
      }),
    ).toMatchObject({
      taxableBase21: 50,
      commission21: 50,
      vatOnCommission21: 10.5,
      impIVA: 23.1,
      taxableCardInterest: 10,
      vatOnCardInterest: 2.1,
      transferFeeAmount: 2.9,
      totalCommissionWithoutVAT: 50,
      nonComputable: 0,
    });
  });

  it.each([
    [input, 100, 21, 0, 0, 0, 0],
    [
      { costTotal: 1105, sale: 221, vat21: 0, vat105: 10.5 },
      0,
      0,
      200,
      21,
      0,
      0,
    ],
    [{ costTotal: 1000, sale: 120, vat21: 0, exempt: 100 }, 0, 0, 0, 0, 120, 0],
    [{ costTotal: 1000, sale: 221, vat21: 0, other: 5 }, 100, 21, 0, 0, 5, 95],
    [
      { costTotal: 2315, sale: 463, vat21: 21, vat105: 10.5 },
      200,
      42,
      200,
      21,
      0,
      0,
    ],
    [{ commission: "exempt" }, 50, 10.5, 0, 0, 60.5, 0],
    [{ commission: "vat10_5", sale: 171 }, 50, 10.5, 100, 10.5, 0, 0],
    [{ commission: "vat21", sale: 181.5 }, 150, 31.5, 0, 0, 0, 0],
    [
      {
        commission: "mixed",
        costTotal: 2315,
        sale: 463,
        vat21: 21,
        vat105: 10.5,
      },
      200,
      42,
      200,
      21,
      0,
      0,
    ],
  ] as const)(
    "calculates the sale per passenger for %o",
    (overrides, base21, iva21, base105, iva105, exempt, nonComputable) => {
      const result = calculateInventoryTax({ ...input, ...overrides });
      expect(result).toMatchObject({
        base21,
        iva21,
        base105,
        iva105,
        exempt,
        fields: { nonComputable },
      });
    },
  );

  it.each([
    [{ sale: 60.5 }, "21"],
    [{ commission: "exempt" }, "21"],
    [{ costTotal: 1105, vat21: 0, vat105: 10.5, commission: "exempt" }, "10_5"],
    [{ vat21: 0, exempt: 60.5 }, "EXEMPT"],
  ] as const)("labels the PDF from the full breakdown for %o", (changes, category) => {
    const { fields } = calculateInventoryTax({ ...input, ...changes });
    if (!fields) throw new Error("Expected a valid breakdown");
    expect(inventoryItemTaxCategory({ fields, revision: "test" })).toBe(category);
  });

  it("does not consume the old note allowance or expand plain text limits", () => {
    const long = note({}).padEnd(1100, "x");
    expect(inventoryNoteLimit(long)).toBeGreaterThanOrEqual(long.length);
    expect(inventoryNoteLimit("a".repeat(1100))).toBe(1000);
  });

  it("uses the confirmed price of a total-priced service without falling back to cost", () => {
    const row = {
      ...inventory,
      note: note({
        pricingMode: "VENTA_TOTAL",
        saleTotalPrice: 1210,
        saleUnitPrice: null,
      }),
    };
    expect(resolveInventoryTax(row, assignment, "auto", false)).toMatchObject({
      base21: 100,
      iva21: 21,
    });
    row.note = note({ pricingMode: "VENTA_TOTAL", saleTotalPrice: 1210.01 });
    expect(
      resolveInventoryTax(row, assignment, "auto", false).error,
    ).toBeTruthy();
  });

  it("accepts decimal commas and requires an explicit amount even for a zero tax cost", () => {
    const draft = {
      tax: inventoryTaxDraft(null),
      total_qty: "10",
      currency: "ARS",
      sale_unit_price: "121,00",
      unit_cost: "605",
      pricing_mode: "MANUAL" as const,
      sale_total_price: "",
    };
    expect(previewInventoryTax(draft).error).toBeTruthy();
    draft.tax.vat21 = "10,50";
    expect(previewInventoryTax(draft).result?.iva21).toBe(21);
    draft.tax.vat21 = "0";
    expect(previewInventoryTax(draft).input?.vat21).toBe(0);
    for (const invalid of ["-1", "1.111", "1,2,3", "1e3", "abc", "99"]) {
      draft.tax.vat21 = invalid;
      expect(previewInventoryTax(draft).error).toBeTruthy();
    }
  });

  it.each([
    { note: null },
    { note: note({ taxable21: 13, invoiceTax: undefined }) },
    { note: note({ invoiceTax: { ...input, vat105: null } }) },
    { note: note({ invoiceTax: { ...input, commission: "unknown" } }) },
    { note: note({ billingMode: "MANUAL" }) },
    { note: note({ saleUnitPrice: null }) },
    { note: note({ costTotalPrice: 600 }) },
    { total_qty: 9 },
    { unit_cost: 55 },
    { currency: "ARS" },
    { currency: null },
  ])("rejects unconfirmed or stale values %o", (changes) => {
    expect(
      resolveInventoryTax(
        { ...inventory, ...changes },
        assignment,
        "auto",
        false,
      ).error,
    ).toBeTruthy();
  });

  it("requires review for agency manual mode, package prices and negotiated assignments", () => {
    expect(
      resolveInventoryTax(inventory, assignment, "manual", false).error,
    ).toBeTruthy();
    expect(
      resolveInventoryTax(inventory, assignment, "auto", true).error,
    ).toBeTruthy();
    for (const changed of [
      { amount: 110 },
      { amount: 0 },
      { currency: "ARS" },
    ]) {
      expect(
        resolveInventoryTax(
          inventory,
          { ...assignment, ...changed },
          "auto",
          false,
        ).error,
      ).toBeTruthy();
    }
  });
});
