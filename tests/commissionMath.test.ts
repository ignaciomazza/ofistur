import { describe, expect, it } from "vitest";

import {
  calculateAgencyShare,
  calculateBookingCommissionAmounts,
  calculateCommissionVatTotal,
  calculateServiceCommissionAmounts,
  selectCommissionBase,
} from "@/lib/earnings/commissionMath";

describe("earnings commission math", () => {
  it("keeps negative booking commission bases as losses", () => {
    expect(
      calculateBookingCommissionAmounts({
        sale: 100,
        cost: 120,
        taxes: 5,
        fee: 2,
        adjustments: 3,
        grossIncomeTax: 1,
      }).margin,
    ).toBe(-31);
  });

  it("keeps negative service commission bases as losses", () => {
    expect(
      calculateServiceCommissionAmounts(
        {
          sale_price: 100,
          totalCommissionWithoutVAT: 10,
          transfer_fee_amount: 12,
          extra_costs_amount: 4,
          extra_taxes_amount: 1,
        },
        0.024,
      ).margin,
    ).toBe(-7);
  });

  it("does not clamp the agency remainder to zero", () => {
    expect(
      calculateAgencyShare({
        margin: -100,
        sellerCommission: -30,
        leaderCommission: -10,
      }),
    ).toBe(-60);
  });

  it.each([
    ["PROFIT", 20, 180],
    ["SALE", 100, 100],
    ["COST", 80, 120],
  ] as const)(
    "calculates %s with the agency remainder from the real margin",
    (basis, seller, agency) => {
      const amounts = calculateBookingCommissionAmounts({
        sale: 1000,
        cost: 800,
      });
      const sellerCommission = selectCommissionBase(basis, amounts) * 0.1;
      expect(sellerCommission).toBe(seller);
      expect(
        calculateAgencyShare({ margin: amounts.margin, sellerCommission }),
      ).toBe(agency);
    },
  );

  it("uses an explicit zero service fee, then the service rate, then the agency rate", () => {
    const service = {
      sale_price: 1000,
      cost_price: 800,
      totalCommissionWithoutVAT: 225,
      extra_costs_amount: 15,
      extra_taxes_amount: 10,
    };
    expect(
      calculateServiceCommissionAmounts(
        { ...service, transfer_fee_pct: 0.05, transfer_fee_amount: 0 },
        0.024,
      ).margin,
    ).toBe(200);
    expect(
      calculateServiceCommissionAmounts(
        { ...service, transfer_fee_pct: 0.05 },
        0.024,
      ).margin,
    ).toBe(150);
    expect(calculateServiceCommissionAmounts(service, 0.024).margin).toBe(176);
  });

  it("uses the service commission VAT fields instead of a fixed rate", () => {
    expect(
      calculateCommissionVatTotal({
        vatOnCommission21: 21,
        vatOnCommission10_5: "10.5",
      }),
    ).toBe(31.5);
  });
});
