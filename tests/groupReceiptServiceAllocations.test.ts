import { describe, expect, it } from "vitest";
import {
  readGroupReceiptServiceAllocations,
  validateGroupReceiptServiceAllocations,
} from "@/lib/groups/receiptServiceAllocations";
import { buildServiceAllocationAvailabilityByCurrency } from "@/utils/receipts/serviceAllocationBudget";

const services = [
  { id: 900000001, currency: "USD", operatorId: 11 },
  { id: 900000002, currency: "USD", operatorId: 12 },
];
const line = (id: number, amount: number) => ({
  service_id: id,
  amount_service: amount,
  service_currency: "USD",
});
const validate = (raw: unknown) =>
  validateGroupReceiptServiceAllocations({
    raw,
    services,
    selectedServiceIds: services.map((s) => s.id),
    receipt: { amount: 100, amount_currency: "USD" },
    creditedByCurrency: { USD: 100 },
  });

describe("manual group receipt service adjustment", () => {
  it("never infers an allocation from receipt services, payments, or amounts", () => {
    expect(
      readGroupReceiptServiceAllocations({
        service_refs: [900000001, 900000002],
        amount: 100,
      }),
    ).toEqual([]);
    expect(validate([])).toEqual([]);
    expect(
      readGroupReceiptServiceAllocations({
        service_allocations: [
          { ...line(900000001, 20), payment_currency: "USD", operator_id: 11 },
        ],
      }),
    ).toEqual([]);
  });
  it("records only explicit amounts and trusted operator identities", () => {
    expect(
      validate([
        { ...line(900000001, 70), operator_id: 999 },
        line(900000002, 30),
      ]),
    ).toMatchObject([
      { amount_service: 70, operator_id: 11 },
      { amount_service: 30, operator_id: 12 },
    ]);
  });
  it("allows a partial allocation without distributing the remaining amount", () => {
    expect(validate([line(900000001, 40)])).toHaveLength(1);
    expect(validate([line(900000001, 40)])[0].amount_service).toBe(40);
  });
  it.each([
    null,
    {},
    [null],
    [line(900000001, 0)],
    [line(900000001, -1)],
    [line(900000001, Infinity)],
  ])("rejects malformed or nonpositive allocations: %j", (raw) => {
    expect(() => validate(raw)).toThrow();
  });
  it("rejects duplicate, unrelated and unselected services", () => {
    expect(() => validate([line(900000001, 40), line(900000001, 10)])).toThrow(
      /repetir/,
    );
    expect(() => validate([line(900000099, 10)])).toThrow(/pasajero/);
    expect(() =>
      validateGroupReceiptServiceAllocations({
        raw: [line(900000002, 10)],
        services,
        selectedServiceIds: [900000001],
        receipt: { amount: 100, amount_currency: "USD" },
        creditedByCurrency: { USD: 100 },
      }),
    ).toThrow(/aplicados/);
  });
  it("rejects exceeding cash, even when each individual service fits", () => {
    expect(() => validate([line(900000001, 70), line(900000002, 40)])).toThrow(
      /disponible/,
    );
  });
  it("rejects a mismatched service currency and requires explicit conversion", () => {
    expect(() =>
      validate([{ ...line(900000001, 20), service_currency: "ARS" }]),
    ).toThrow(/moneda/);
    expect(() =>
      validate([{ ...line(900000001, 20), payment_currency: "ARS" }]),
    ).toThrow(/contravalor/);
  });
  it("accepts explicit cross currency amounts without an inferred rate or split", () => {
    const result = validateGroupReceiptServiceAllocations({
      raw: [
        {
          ...line(900000001, 40),
          payment_currency: "ARS",
          amount_payment: 40000,
        },
      ],
      selectedServiceIds: [900000001],
      services,
      receipt: {
        amount: 100000,
        amount_currency: "ARS",
        base_amount: 100,
        base_currency: "USD",
        payments: [{ amount: 100000, payment_currency: "ARS" }],
      },
      creditedByCurrency: { USD: 100 },
    });
    expect(result[0]).toMatchObject({
      amount_service: 40,
      amount_payment: 40000,
      fx_rate: 1000,
    });
  });
  it("rejects converted service amounts larger than the passenger's credited amount", () => {
    expect(() =>
      validateGroupReceiptServiceAllocations({
        raw: [
          {
            ...line(900000001, 110),
            payment_currency: "ARS",
            amount_payment: 100000,
          },
        ],
        selectedServiceIds: [900000001],
        services,
        receipt: {
          amount: 100000,
          amount_currency: "ARS",
          base_amount: 100,
          base_currency: "USD",
          payments: [{ amount: 100000, payment_currency: "ARS" }],
        },
        creditedByCurrency: { USD: 100 },
      }),
    ).toThrow(/acreditado/);
  });
  it("retains ordinary payment plus fee and general conversion budget rules", () => {
    expect(
      buildServiceAllocationAvailabilityByCurrency({
        amount: 100000,
        amount_currency: "ARS",
        payment_fee_amount: 1000,
        base_amount: 100,
        base_currency: "USD",
        payments: [
          { amount: 100000, payment_currency: "ARS", fee_amount: 1000 },
        ],
      }),
    ).toEqual({ ARS: 101000, USD: 100 });
  });
});
