import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  prisma: {
    financeAccount: { findFirst: vi.fn() },
    financeAccountOpeningBalance: { findFirst: vi.fn() },
    receipt: { findMany: vi.fn() },
    travelGroupReceipt: { findMany: vi.fn() },
    travelGroupOperatorPayment: { findMany: vi.fn() },
    otherIncome: { findMany: vi.fn() },
    investment: { findMany: vi.fn() },
    financeTransfer: { findMany: vi.fn() },
    financeAccountAdjustment: { findMany: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", async () => {
  const actual =
    await vi.importActual<typeof import("@prisma/client")>("@prisma/client");
  return {
    default: mocks.prisma,
    Prisma: actual.Prisma,
  };
});

import { computeExpectedAccountBalanceAtDate } from "@/lib/financeAccountBalance";

describe("finance account balance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.financeAccount.findFirst.mockResolvedValue({
      id_account: 7,
      name: "Caja USD",
      currency: "USD",
    });
    mocks.prisma.financeAccountOpeningBalance.findFirst.mockResolvedValue(null);
    mocks.prisma.receipt.findMany.mockResolvedValue([]);
    mocks.prisma.travelGroupReceipt.findMany.mockResolvedValue([]);
    mocks.prisma.travelGroupOperatorPayment.findMany.mockResolvedValue([]);
    mocks.prisma.otherIncome.findMany.mockResolvedValue([]);
    mocks.prisma.investment.findMany.mockResolvedValue([]);
    mocks.prisma.financeTransfer.findMany.mockResolvedValue([]);
    mocks.prisma.financeAccountAdjustment.findMany.mockResolvedValue([]);
  });

  it("counts receipt payment lines by their own currency", async () => {
    mocks.prisma.receipt.findMany.mockResolvedValue([
      {
        amount: new Prisma.Decimal(1_000_000),
        amount_currency: "ARS",
        currency: "ARS",
        account_id: null,
        counter_amount: null,
        counter_currency: null,
        payments: [
          {
            amount: new Prisma.Decimal(50),
            account_id: 7,
            payment_currency: "USD",
          },
          {
            amount: new Prisma.Decimal(1_000_000),
            account_id: 8,
            payment_currency: "ARS",
          },
        ],
      },
    ]);

    const result = await computeExpectedAccountBalanceAtDate(
      50,
      7,
      "USD",
      new Date("2026-06-26T12:00:00Z"),
    );

    expect(result.expected).toBe(50);
  });

  it("includes group cash lines once and attributes split operator payments to their own accounts", async () => {
    mocks.prisma.travelGroupReceipt.findMany.mockResolvedValue([
      {
        amount: 1000,
        currency: "USD",
        amount_currency: "USD",
        counter_amount: null,
        counter_currency: null,
        account: "Caja USD",
        payment_method: "Transferencia",
        metadata: {
          payments: [
            { amount: 80, payment_currency: "USD", account_id: 7 },
            { amount: 20, payment_currency: "USD", account_id: 8 },
            { amount: 20000, payment_currency: "ARS", account_id: 7 },
          ],
        },
      },
    ]);
    mocks.prisma.travelGroupOperatorPayment.findMany.mockResolvedValue([
      {
        amount: 50,
        currency: "USD",
        account: "Otra cuenta",
        payment_method: "Transferencia",
        payload: {
          payments: [
            {
              amount: 30,
              payment_currency: "USD",
              account: "Caja USD",
              payment_method: "Transferencia",
            },
            {
              amount: 20,
              payment_currency: "USD",
              account: "Otra cuenta",
              payment_method: "Transferencia",
            },
          ],
        },
      },
    ]);
    const result = await computeExpectedAccountBalanceAtDate(
      50,
      7,
      "USD",
      new Date("2026-06-26T12:00:00Z"),
    );
    expect(result.expected).toBe(50);
  });

  it("handles legacy group receipt counter currency and group payments without payment lines", async () => {
    mocks.prisma.travelGroupReceipt.findMany.mockResolvedValue([
      {
        amount: 100000,
        currency: "ARS",
        amount_currency: "ARS",
        counter_amount: 100,
        counter_currency: "USD",
        account: "Caja USD",
        payment_method: null,
        metadata: null,
      },
    ]);
    mocks.prisma.travelGroupOperatorPayment.findMany.mockResolvedValue([
      {
        amount: 25,
        currency: "USD",
        account: "Caja USD",
        payment_method: null,
        payload: null,
      },
    ]);
    const result = await computeExpectedAccountBalanceAtDate(
      50,
      7,
      "USD",
      new Date("2026-06-26T12:00:00Z"),
    );
    expect(result.expected).toBe(75);
  });

  it("keeps group queries inside the agency and the opening balance date window", async () => {
    const from = new Date("2026-06-01T03:00:00Z");
    const to = new Date("2026-06-26T12:00:00Z");
    mocks.prisma.financeAccountOpeningBalance.findFirst.mockResolvedValue({
      amount: 400,
      effective_date: from,
    });
    const result = await computeExpectedAccountBalanceAtDate(50, 7, "USD", to);
    expect(result.expected).toBe(400);
    expect(mocks.prisma.travelGroupReceipt.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id_agency: 50, issue_date: { gte: from, lte: to } },
      }),
    );
    expect(
      mocks.prisma.travelGroupOperatorPayment.findMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id_agency: 50,
          OR: [
            { paid_at: { gte: from, lte: to } },
            {
              AND: [{ paid_at: null }, { created_at: { gte: from, lte: to } }],
            },
          ],
        },
      }),
    );
  });
});
