import type { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCyclePricingSnapshot } from "@/services/collections/core/pricing";
import { calcMonthlyTotal, type PlanKey } from "@/lib/billing/pricing";

function setup(plan: PlanKey = "medio", users = 6) {
  const tx = {
    agencyBillingConfig: {
      findUnique: vi.fn().mockResolvedValue({
        plan_key: plan,
        billing_users: users,
        user_limit: null,
      }),
    },
    agencyBillingAdjustment: { findMany: vi.fn().mockResolvedValue([]) },
    agencyStorageConfig: { findUnique: vi.fn().mockResolvedValue({ enabled: false }) },
  };
  const input = {
    tx: tx as unknown as Prisma.TransactionClient,
    agencyId: 10,
    subscriptionDiscountPct: 10,
    methodType: null,
    fxRateDate: new Date("2026-10-08T03:00:00Z"),
    fxRateArsPerUsd: 1300,
    anchorDate: new Date("2026-10-08T03:00:00Z"),
  };
  return { tx, input };
}

describe("collections use final monthly prices", () => {
  beforeEach(() => {
    vi.stubEnv("BILLING_DEFAULT_VAT_RATE", "0.21");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["basico", "medio", "pro"] as const)(
    "matches the %s quote and reconciles net, tax and charge amounts",
    async (plan) => {
      for (const users of [3, 4, 6, 10, 11, 13, 20]) {
        const { input } = setup(plan, users);
        const pricing = await buildCyclePricingSnapshot(input);
        const total = calcMonthlyTotal(plan, users);

        expect(pricing.totalUsd).toBe(total);
        expect(pricing.totalArs).toBe(total * 1300);
        expect(pricing.netAmountUsd + pricing.vatAmountUsd).toBeCloseTo(total, 2);
        expect(
          pricing.preDiscountNetUsd + pricing.vatAmountUsd - pricing.discountAmountUsd,
        ).toBeCloseTo(total, 2);
      }
    },
  );

  it("preserves the direct debit discount on the final amount", async () => {
    const { input } = setup();
    const pricing = await buildCyclePricingSnapshot({
      ...input,
      methodType: "DIRECT_DEBIT_CBU_GALICIA",
    });

    expect(pricing.totalUsd).toBe(49.5);
    expect(pricing.totalArs).toBe(64350);
    expect(pricing.netAmountUsd + pricing.vatAmountUsd).toBeCloseTo(49.5, 2);
    expect(
      pricing.preDiscountNetUsd + pricing.vatAmountUsd - pricing.discountAmountUsd,
    ).toBeCloseTo(49.5, 2);
  });

  it.each([
    ["fixed", 5, 50],
    ["percent", 10, 49.5],
  ] as const)("applies %s discounts to the final amount", async (mode, value, total) => {
    const { tx, input } = setup();
    tx.agencyBillingAdjustment.findMany.mockResolvedValue([
      { id_adjustment: 1, label: "Promoción", kind: "discount", mode, value, currency: "USD" },
    ]);
    const pricing = await buildCyclePricingSnapshot(input);

    expect(pricing.totalUsd).toBe(total);
    expect(pricing.netAmountUsd + pricing.vatAmountUsd).toBeCloseTo(Number(total), 2);
    expect(pricing.baseAmountUsd + pricing.addonsTotalUsd).toBeCloseTo(
      pricing.preDiscountNetUsd,
      2,
    );
  });

  it("does not add tax again when using a different internal rate", async () => {
    vi.stubEnv("BILLING_DEFAULT_VAT_RATE", "0.105");
    const { input } = setup();
    const pricing = await buildCyclePricingSnapshot(input);

    expect(pricing.totalUsd).toBe(55);
    expect(pricing.netAmountUsd).toBe(49.77);
    expect(pricing.vatAmountUsd).toBe(5.23);
  });

  it("preserves optional storage and never produces a negative charge", async () => {
    const { tx, input } = setup();
    tx.agencyStorageConfig.findUnique.mockResolvedValue({ enabled: true });
    expect((await buildCyclePricingSnapshot(input)).totalUsd).toBe(103.4);

    tx.agencyBillingAdjustment.findMany.mockResolvedValue([
      { id_adjustment: 1, label: "Bonificación", kind: "discount", mode: "fixed", value: 200, currency: "USD" },
    ]);
    const pricing = await buildCyclePricingSnapshot(input);
    expect(pricing.totalUsd).toBe(0);
    expect(pricing.netAmountUsd).toBe(0);
    expect(pricing.vatAmountUsd).toBe(0);
  });
});
