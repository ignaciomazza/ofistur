import type { NextApiRequest, NextApiResponse } from "next";
import { describe, expect, it, vi } from "vitest";
import {
  reconcileCustomer,
  selectReceiptPdfServices,
} from "@/utils/receipts/serviceScope";

const mock = vi.hoisted(() => {
  vi.stubEnv("JWT_SECRET", "receipt-service-scope-test");
  return { create: vi.fn(async () => ({ id_receipt: 1 })) };
});

vi.mock("jose", () => ({
  jwtVerify: async () => ({
    payload: { id_user: 1, id_agency: 1, role: "administrativo" },
  }),
}));
vi.mock("@/lib/accessControl", () => ({
  getFinanceSectionGrants: async () => [],
}));
vi.mock("@/lib/schemaColumns", () => ({ hasSchemaColumn: async () => true }));
vi.mock("@/lib/agencyCounters", () => ({
  getNextAgencyCounter: async () => 1,
}));
vi.mock("@/lib/prisma", async () => ({
  Prisma: (await import("@prisma/client")).Prisma,
  default: {
    booking: { findUnique: async () => ({ id_agency: 1 }) },
    serviceCalcConfig: {
      findUnique: async () => ({ use_booking_sale_total: false }),
    },
    service: {
      findMany: async () => [
        {
          id_service: 12,
          currency: "USD",
          sale_price: 1674.25,
          card_interest: 0,
        },
        {
          id_service: 13,
          currency: "USD",
          sale_price: 2925.75,
          card_interest: 0,
        },
        {
          id_service: 124,
          currency: "ARS",
          sale_price: 163080,
          card_interest: 0,
        },
      ],
    },
    receipt: {
      create: mock.create,
      findUnique: async () => null,
      findMany: async () =>
        [1800, 1500, 1300].map((amount) => ({
          serviceIds: amount === 1500 ? [12, 13, 124] : [12, 13],
          service_allocations: [],
          amount,
          amount_currency: "USD",
          payments: [{ amount, payment_currency: "USD" }],
        })),
    },
    receiptPayment: { createMany: vi.fn() },
    financePaymentMethod: { findMany: async () => [] },
    $executeRaw: vi.fn(),
    async $transaction(fn: (tx: unknown) => unknown) {
      return fn(this);
    },
  },
}));

import handler from "@/pages/api/receipts/index";

async function createReceipt(
  amount: number,
  currency: string,
  serviceIds: number[],
) {
  const req = {
    method: "POST",
    cookies: { token: "test" },
    body: {
      booking: { id_booking: 4 },
      concept: "pago total",
      amountString: "importe de prueba",
      amountCurrency: currency,
      payments: [{ amount, payment_method_id: 1, payment_currency: currency }],
      serviceIds,
    },
  };
  const res = {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  };
  await handler(
    req as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return res;
}

describe("Recibos por servicio", () => {
  it("acepta el pago exacto en ARS si un recibo anterior en USD incluía también el servicio en pesos", async () => {
    const result = await createReceipt(163080, "ARS", [124]);
    expect(result.status).toHaveBeenCalledWith(201);
    expect(mock.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        amount: 163080,
        amount_currency: "ARS",
        serviceIds: [124],
      }),
    });
    expect(result.json.mock.calls[0][0]).not.toHaveProperty(
      "client_credit_excess",
    );
  });

  it.each([
    [163081, "ARS", [124]],
    [1, "USD", [12, 13, 124]],
  ] as const)(
    "sigue rechazando excesos reales en %s %s",
    async (amount, currency, ids) => {
      mock.create.mockClear();
      const result = await createReceipt(amount, currency, [...ids]);
      expect(result.status).toHaveBeenCalledWith(400);
      expect(result.json).toHaveBeenCalledWith({
        error: `El recibo excede el saldo pendiente en ${currency}.`,
      });
      expect(mock.create).not.toHaveBeenCalled();
    },
  );

  it("prorratea sólo en la moneda aplicada, con reparto equitativo sin precios", () => {
    const result = reconcileCustomer({
      services: ["ARS", "ARS", "USD", "USD"].map((currency, i) => ({
        id_service: i + 1,
        currency,
        sale_price: [1, 3, 0, 0][i],
      })),
      receipts: [
        {
          payments: [
            { amount: 100, payment_currency: "ARS" },
            { amount: 60, payment_currency: "USD" },
            { amount: 20, payment_currency: "EUR" },
          ],
        },
      ],
      selectedServiceIds: [2, 3],
      bookingSaleMode: false,
      manual: false,
    });
    expect(result.paid).toEqual({ ARS: 75, USD: 30 });
    expect(result.unallocated).toEqual({ EUR: 20 });
  });

  it("el PDF muestra sólo el servicio con importe entre los 43 seleccionados", () => {
    const ids = Array.from({ length: 43 }, (_, i) => 840 + i);
    const services = ids.map((id_service) => ({ id_service }));
    const result = selectReceiptPdfServices(services, ids, [
      { service_id: 869, amount_service: 0 },
      { service_id: 870, amount_service: "217200" },
    ]);
    expect(result).toEqual([{ id_service: 870 }]);
    expect(selectReceiptPdfServices(services, [869, 871], [])).toEqual([
      { id_service: 869 },
      { id_service: 871 },
    ]);
  });
});
