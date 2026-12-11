import { describe, expect, it } from "vitest";
import { calcExtraUsersCost, calcMonthlyTotal } from "@/lib/billing/pricing";

describe("tax-inclusive monthly prices", () => {
  it.each([
    ["basico", 30],
    ["medio", 50],
    ["pro", 60],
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
      expect(calcMonthlyTotal("basico", users)).toBe(30 + extra);
      expect(calcMonthlyTotal("medio", users)).toBe(50 + extra);
      expect(calcMonthlyTotal("pro", users)).toBe(60 + extra);
    },
  );

  it("normalizes invalid and fractional user counts", () => {
    expect(calcMonthlyTotal("medio", NaN)).toBe(50);
    expect(calcMonthlyTotal("medio", -1)).toBe(50);
    expect(calcMonthlyTotal("medio", 4.9)).toBe(55);
  });

  it("keeps the final plan price when the internal VAT rate changes", () => {
    expect(calcMonthlyTotal("medio", 6, { vatRate: 0.105 })).toBe(65);
    expect(calcMonthlyTotal("medio", 6, { vatRate: 0 })).toBe(65);
  });

  it("preserves the separately contracted storage add-on", () => {
    expect(calcMonthlyTotal("medio", 6, { storageEnabled: false })).toBe(65);
    expect(calcMonthlyTotal("medio", 6, { storageEnabled: true })).toBeCloseTo(113.4, 2);
  });
});
