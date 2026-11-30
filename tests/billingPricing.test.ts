import { describe, expect, it } from "vitest";
import { calcExtraUsersCost, calcMonthlyTotal } from "@/lib/billing/pricing";

describe("tax-inclusive monthly prices", () => {
  it.each([
    ["basico", 20],
    ["medio", 40],
    ["pro", 50],
  ] as const)("keeps %s at USD %i for up to three users", (plan, price) => {
    for (const users of [1, 2, 3]) {
      expect(calcMonthlyTotal(plan, users)).toBe(price);
    }
  });

  it.each([4, 7, 8, 10, 11, 12, 13, 20])(
    "charges USD 5 per extra user without infrastructure tiers at %i users",
    (users) => {
      const extra = (users - 3) * 5;
      expect(calcExtraUsersCost(users)).toBe(extra);
      expect(calcMonthlyTotal("basico", users)).toBe(20 + extra);
      expect(calcMonthlyTotal("medio", users)).toBe(40 + extra);
      expect(calcMonthlyTotal("pro", users)).toBe(50 + extra);
    },
  );

  it("normalizes invalid and fractional user counts", () => {
    expect(calcMonthlyTotal("medio", NaN)).toBe(40);
    expect(calcMonthlyTotal("medio", -1)).toBe(40);
    expect(calcMonthlyTotal("medio", 4.9)).toBe(45);
  });

  it("keeps the final plan price when the internal VAT rate changes", () => {
    expect(calcMonthlyTotal("medio", 6, { vatRate: 0.105 })).toBe(55);
    expect(calcMonthlyTotal("medio", 6, { vatRate: 0 })).toBe(55);
  });

  it("preserves the separately contracted storage add-on", () => {
    expect(calcMonthlyTotal("medio", 6, { storageEnabled: false })).toBe(55);
    expect(calcMonthlyTotal("medio", 6, { storageEnabled: true })).toBeCloseTo(103.4, 2);
  });
});
