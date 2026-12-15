import {
  accountsForQuery,
  creditAccountQuery,
} from "@/utils/receipts/creditMethods";
import { unpaidCost } from "@/app/balances/bookingAmounts";
import {
  splitWithinBalances,
  reconcileCustomer,
} from "@/utils/receipts/serviceScope";
import { readPassengerSaleConfig } from "@/lib/groups/passengerSaleTotals";
import { describe, expect, it, vi } from "vitest";
import {
  calculateBookingAmounts,
  type BookingFinancialInput,
} from "@/app/balances/bookingAmounts";
import { buildServiceFinancialRows } from "@/app/balances/serviceRows";
import { loadOperatorPaidByService } from "@/lib/operatorPayments/bookingBalances";

const db = vi.hoisted(() => ({
  investmentServiceAllocation: { groupBy: vi.fn() },
  investment: { findMany: vi.fn() },
  service: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/operatorPayments/categories", () => ({
  getOperatorCategoryNames: async () => ["Mayoristas"],
}));

function report(booking: BookingFinancialInput, agencyDefault = false) {
  const amounts = calculateBookingAmounts(booking, agencyDefault, "auto");
  const rows = buildServiceFinancialRows({
    services: booking.services,
    bookingSaleNoInt: amounts.saleNoInt,
    bookingPaid: amounts.paid,
    bookingDebt: amounts.debt,
    bookingOperatorDebt: amounts.operatorDebt,
    customerByService: amounts.customerByService,
    operatorDebtByService: amounts.operatorDebtByService,
    transferFeePct: 0,
    useBookingSaleTotal: amounts.useBookingSaleTotal,
  });
  return { amounts, rows };
}

describe("Saldos por reserva y servicio", () => {
  it.each([
    ["auto", false, 112.1],
    ["manual", false, 100],
    ["auto", true, 240],
    ["manual", true, 240],
  ] as const)(
    "modo %s, venta por reserva %s, con interés desglosado y otro servicio con solo costo",
    (mode, byBooking, expected) => {
      const booking = {
        use_booking_sale_total_override: byBooking,
        sale_totals: { ARS: 240 },
        services: [
          {
            id_service: 1,
            currency: "ARS",
            sale_price: 100,
            cost_price: 60,
            tax_21: 10.5,
            taxableCardInterest: 10,
            vatOnCardInterest: 2.1,
            card_interest: 12.1,
          },
          { id_service: 2, currency: "ARS", cost_price: 40 },
        ],
        Receipt: [{ amount: 50, amount_currency: "ARS" }],
      };
      const amounts = calculateBookingAmounts(booking, !byBooking, mode);
      expect(amounts.cost.ARS).toBe(100);
      expect(amounts.operatorDebt.ARS).toBe(100);
      expect(amounts.debt.ARS).toBeCloseTo(expected - 50, 2);
      const rows = amounts.customerByService;
      expect(rows.reduce((n, row) => n + row.sale, 0)).toBeCloseTo(expected, 2);
      expect(rows.reduce((n, row) => n + row.paid, 0)).toBe(50);
    },
  );

  it("separa líneas de un mismo recibo y conserva los centavos en el CSV del paquete", () => {
    const { amounts, rows } = report({
      use_booking_sale_total_override: true,
      sale_totals: { ARS: 100, USD: 40 },
      services: [
        { currency: "ARS" },
        { currency: "ARS" },
        { currency: "ARS" },
        { currency: "USD" },
      ],
      Receipt: [
        {
          amount_currency: "ARS",
          amount: 135,
          payment_fee_amount: 5,
          payments: [
            { amount: "95", fee_amount: "5", payment_currency: "ARS" },
            { amount: "40", payment_currency: "USD" },
          ],
        },
      ],
    });
    expect(amounts.paid).toEqual({ ARS: 100, USD: 40 });
    expect(amounts.debt).toEqual({ ARS: 0, USD: 0 });
    expect(rows.map((r) => r.saleNoInt.ARS)).toEqual([33.33, 33.34, 33.33, 0]);
  });

  it("separa el paquete en ARS y USD, incluyendo el cobro en pesos convertido a USD", () => {
    const { amounts, rows } = report({
      use_booking_sale_total_override: true,
      sale_totals: { ARS: 2231600, USD: 2400 },
      services: [
        {
          currency: "ARS",
          sale_price: 0,
          cost_price: 287739.16,
          operator_paid: 284639.16,
        },
        {
          currency: "ARS",
          sale_price: 0,
          cost_price: 695080.51,
          operator_paid: 691980.51,
        },
        {
          currency: "ARS",
          sale_price: 0,
          cost_price: 582427.95,
          operator_paid: 579327.95,
        },
        { currency: "USD", sale_price: 0, cost_price: 2072.94 },
        {
          currency: "ARS",
          sale_price: 0,
          cost_price: 143545.56,
          operator_paid: 143545.56,
        },
      ],
      Receipt: [
        { amount_currency: "ARS", amount: 2231600 },
        {
          amount_currency: "ARS",
          amount: 3692400,
          base_currency: "USD",
          base_amount: "2400",
        },
      ],
    });
    expect(amounts.saleNoInt).toEqual({ ARS: 2231600, USD: 2400 });
    expect(amounts.paid).toEqual(amounts.saleNoInt);
    expect(amounts.debt).toEqual({ ARS: 0, USD: 0 });
    expect(amounts.operatorDebt).toEqual({ ARS: 9300, USD: 2072.94 });
    expect(amounts.operatorPaid).toEqual({ ARS: 1699493.18, USD: 0 });
    expect(rows.map((row) => row.saleNoInt.ARS)).toEqual([
      557900, 557900, 557900, 0, 557900,
    ]);
    expect(rows[3].saleNoInt.USD).toBe(2400);
    expect(rows.map((row) => row.operatorDebt.ARS)).toEqual([
      3100, 3100, 3100, 0, 0,
    ]);
    expect(rows[3].operatorDebt.USD).toBe(2072.94);
    expect(rows.every((row) => row.debt.ARS === 0 && row.debt.USD === 0)).toBe(
      true,
    );
  });

  it("respeta la venta local aunque la agencia facture por servicio y separa los pagos de operadores", () => {
    const { amounts, rows } = report({
      use_booking_sale_total_override: true,
      sale_totals: { ARS: 2475600 },
      services: [
        {
          currency: "ARS",
          sale_price: 0,
          cost_price: 1241781.35,
          operator_paid: 1238921.35,
        },
        {
          currency: "ARS",
          sale_price: 0,
          cost_price: 195718.85,
          operator_paid: 192858.85,
        },
        {
          currency: "ARS",
          sale_price: 0,
          cost_price: 975542.35,
          operator_paid: 972682.35,
        },
      ],
      Receipt: [{ amount: 2475600, amount_currency: "ARS" }],
    });
    expect(amounts.debt.ARS).toBe(0);
    expect(amounts.operatorDebt.ARS).toBe(8580);
    expect(rows.map((row) => row.saleNoInt.ARS)).toEqual([
      825200, 825200, 825200,
    ]);
    expect(rows.map((row) => row.operatorPaid.ARS)).toEqual([
      1238921.35, 192858.85, 972682.35,
    ]);
  });

  it("hereda el modo de la agencia y conserva la deuda del operador si no hay pagos ni vencimientos", () => {
    const { amounts } = report(
      {
        use_booking_sale_total_override: null,
        sale_totals: { USD: 9200 },
        services: [{ currency: "USD", sale_price: 0, cost_price: 4372.96 }],
        Receipt: [{ amount: 3000, amount_currency: "USD" }],
      },
      true,
    );
    expect(amounts.debt.USD).toBe(6200);
    expect(amounts.operatorDebt.USD).toBe(4372.96);
  });

  it("respeta el modo por servicio explícito y no duplica pagos de vencimientos saldados", () => {
    const { amounts } = report(
      {
        use_booking_sale_total_override: false,
        sale_totals: { ARS: 500 },
        services: [
          {
            id_service: 1,
            currency: "ARS",
            sale_price: 200,
            card_interest: 20,
            cost_price: 150,
            operator_paid: 100,
          },
        ],
        Receipt: [
          { amount: 190, payment_fee_amount: "10", amount_currency: "ARS" },
        ],
        OperatorDue: [
          { service_id: 1, amount: "100", status: "Pagada", currency: "ARS" },
          { service_id: 1, amount: "50", status: "Pendiente", currency: "ARS" },
        ],
      },
      true,
    );
    expect(amounts.saleNoInt.ARS).toBe(200);
    expect(amounts.debt.ARS).toBe(20);
    expect(amounts.operatorDebt.ARS).toBe(50);
  });

  it("usa las ventas de servicios si todavía no se cargó un total", () => {
    const { amounts } = report(
      {
        services: [{ currency: "ARS", sale_price: 500 }],
        Receipt: [],
      },
      true,
    );
    expect(amounts.saleNoInt.ARS).toBe(500);
  });
});

describe("Pagos a operadores", () => {
  it("suma las imputaciones y reparte un pago histórico por costo sin duplicarlo entre páginas", async () => {
    db.investmentServiceAllocation.groupBy.mockResolvedValue([
      { service_id: 1, _sum: { amount_service: "150.05" } },
    ]);
    db.investment.findMany.mockResolvedValue([
      {
        id_investment: 10,
        serviceIds: [1, 2],
        currency: "ARS",
        amount: "300",
        payment_fee_amount: 0,
      },
      {
        id_investment: 11,
        serviceIds: [],
        operator_id: 2,
        booking_id: 5,
        currency: "ARS",
        amount: 150000,
        base_currency: "USD",
        base_amount: "100",
      },
    ]);
    db.service.findMany.mockResolvedValue([
      { id_service: 2, id_operator: 1, currency: "ARS", cost_price: 200 },
    ]);
    const paid = await loadOperatorPaidByService(1, [
      {
        id_booking: 5,
        services: [
          { id_service: 1, id_operator: 1, currency: "ARS", cost_price: 400 },
          { id_service: 3, id_operator: 2, currency: "USD", cost_price: 500 },
        ],
      },
    ]);
    expect(paid).toEqual(
      new Map([
        [1, 350.05],
        [3, 100],
      ]),
    );
    const filter =
      db.investmentServiceAllocation.groupBy.mock.calls[0][0].where;
    expect(filter.service_id.in).toEqual([1, 3]);
    expect(filter.investment.id_agency).toBe(1);
    expect(filter.investment.OR).toContainEqual({
      category: { in: ["Mayoristas"] },
    });
    expect(db.investment.findMany.mock.calls[0][0].where.AND).toContainEqual({
      allocations: { none: {} },
    });
  });
});

describe("Conciliación entre Saldos y el desglose por servicio", () => {
  it("no vuelve a sumar la moneda del cobro cuando se imputó en otra", () => {
    const { amounts, rows } = report({
      services: [
        { id_service: 1, currency: "ARS", sale_price: 404700 },
        { id_service: 2, currency: "USD", sale_price: 2415 },
      ],
      Receipt: [
        {
          amount: 2700,
          amount_currency: "USD",
          base_amount: 404700,
          base_currency: "ARS",
          serviceIds: [1, 2],
          service_allocations: [
            { service_id: 1, amount_service: 404700 },
            { service_id: 2, amount_service: 2415 },
          ],
        },
      ],
    });
    expect(amounts.debt).toEqual({ ARS: 0, USD: 0 });
    expect(rows.map((r) => r.paid)).toEqual([
      { ARS: 404700, USD: 0 },
      { ARS: 0, USD: 2415 },
    ]);
  });
  it("respeta la moneda de venta de un paquete aunque el operador cobre en otra", () => {
    const { amounts, rows } = report(
      {
        sale_totals: { USD: 720 },
        services: [
          { id_service: 1, currency: "ARS", sale_price: 0 },
          { id_service: 2, currency: "USD", sale_price: 0 },
        ],
        Receipt: [
          {
            amount: 720,
            amount_currency: "USD",
            service_allocations: [
              { service_id: 1, amount_service: 472500 },
              { service_id: 2, amount_service: 405 },
            ],
          },
        ],
      },
      true,
    );
    expect(amounts.debt).toEqual({ ARS: 0, USD: 0 });
    expect(rows.map((r) => r.paid)).toEqual([
      { ARS: 0, USD: 0 },
      { ARS: 0, USD: 720 },
    ]);
  });
  it("señala un paquete sin precio y conserva tanto los cobros como el neto", () => {
    const booking = {
      services: [
        { id_service: 1, currency: "ARS", sale_price: 0, cost_price: 850 },
      ],
      Receipt: [{ amount: 900, amount_currency: "ARS" }],
    };
    for (const mode of ["auto", "manual"] as const) {
      const totals = (overrides: Partial<BookingFinancialInput>) =>
        calculateBookingAmounts({ ...booking, ...overrides }, true, mode);
      expect(totals({ sale_totals: null })).toMatchObject({
        salePending: true,
        paid: { ARS: 900 },
        debt: { ARS: -900 },
      });
      expect(totals({ sale_totals: { ARS: "" } }).salePending).toBe(true);
      expect(totals({ sale_totals: { ARS: 0 } }).salePending).toBe(false);
      expect(totals({ sale_totals: { USD: 100 } }).salePending).toBe(false);
      expect(
        totals({ use_booking_sale_total_override: false }).salePending,
      ).toBe(false);
      expect(
        totals({ services: [{ ...booking.services[0], sale_price: 960 }] }),
      ).toMatchObject({
        salePending: false,
        debt: { ARS: 60 },
      });
    }
    expect(
      report({ ...booking, use_booking_sale_total_override: true }).amounts
        .salePending,
    ).toBe(true);
  });
  it("acota la leyenda de cancelación al servicio cuando queda otra moneda pendiente", () => {
    const input = {
      services: [
        { id_service: 1, currency: "ARS", sale_price: 121000 },
        { id_service: 2, currency: "USD", sale_price: 100 },
      ],
      receipts: [
        { amount_currency: "ARS", amount: 120834, serviceIds: [1] },
        { amount_currency: "USD", amount: 100, serviceIds: [2] },
      ],
      bookingSaleMode: false,
      manual: false,
      selectedServiceIds: [2],
    };
    expect(reconcileCustomer(input)).toMatchObject({
      remaining: { USD: 0 },
      hasPendingOutsideSelection: true,
    });
    expect(
      reconcileCustomer({ ...input, selectedServiceIds: [1, 2] }),
    ).toMatchObject({
      remaining: { ARS: 166, USD: 0 },
      hasPendingOutsideSelection: false,
    });
    expect(
      reconcileCustomer({
        ...input,
        bookingSaleMode: true,
        bookingSaleTotals: { USD: 100 },
      }).hasPendingOutsideSelection,
    ).toBe(false);
  });
  it("mantiene aparte los ajustes no imputados y no los oculta con un saldo cero", () => {
    const { amounts, rows } = report({
      services: [{ id_service: 1, currency: "ARS", sale_price: 1576200 }],
      Receipt: [
        {
          amount: 1576200,
          amount_currency: "ARS",
          payment_fee_amount: 40112.22,
          service_allocations: [{ service_id: 1, amount_service: 1576200 }],
        },
      ],
    });
    expect(amounts.debt.ARS).toBe(-40112.22);
    expect(rows[0].debt.ARS).toBe(0);
    expect(rows[1]).toMatchObject({
      id_service: null,
      type: "Sin imputar",
      paid: { ARS: 40112.22 },
      debt: { ARS: -40112.22 },
    });
  });
  it("no proyecta EUR a pesos y respeta vencimientos por servicio", () => {
    const { amounts, rows } = report({
      services: [
        { id_service: 1, currency: "EUR", sale_price: 1200, cost_price: 500 },
        { id_service: 2, currency: "USD", cost_price: 80 },
        { id_service: 3, currency: "ARS", cost_price: 210, operator_paid: 120 },
        { id_service: 4, currency: "ARS", cost_price: 300 },
      ],
      Receipt: [{ amount: 1000, amount_currency: "EUR" }],
      OperatorDue: [
        { service_id: 2, currency: "USD", amount: 80, status: "CANCELADA" },
        { service_id: 3, currency: "ARS", amount: 100, status: "PAGADA" },
        { service_id: 3, currency: "ARS", amount: 110, status: "PENDIENTE" },
      ],
    });
    expect(amounts.operatorDebt).toEqual({ ARS: 390, USD: 0 });
    expect(amounts.saleNoInt.ARS).toBe(0);
    expect(amounts.paid.ARS).toBe(0);
    expect(rows.map((r) => r.operatorDebt.ARS)).toEqual([0, 90, 300]);
  });
  it("cuenta una sola vez el ajuste con base sin líneas y conserva un reverso", () => {
    const { amounts } = report({
      services: [{ id_service: 1, currency: "ARS", sale_price: 150 }],
      Receipt: [
        {
          amount: 100,
          amount_currency: "ARS",
          base_amount: 100,
          base_currency: "ARS",
          payment_fee_amount: "5",
        },
        { amount: -20, amount_currency: "ARS" },
      ],
    });
    expect(amounts.paid.ARS).toBe(85);
    expect(amounts.debt.ARS).toBe(65);
  });
  it("conserva centavos y no cambia el resultado al reordenar servicios", () => {
    const services = [1, 2, 3].map((id_service) => ({
      id_service,
      currency: "ARS",
      sale_price: 100,
    }));
    for (const order of [services, [...services].reverse()]) {
      const { rows } = report({
        services: order,
        Receipt: [{ amount: 100, amount_currency: "ARS" }],
      });
      expect(rows.find((r) => r.id_service === 2)?.paid.ARS).toBe(33.34);
      expect(rows).toHaveLength(3);
      expect(rows.reduce((n, r) => n + r.paid.ARS, 0)).toBeCloseTo(100);
      expect(rows.every((r) => r.debt.ARS + r.paid.ARS === 100)).toBe(true);
    }
  });
});

describe("Límites de cobro y cargas incompletas", () => {
  it("redistribuye hasta el saldo de cada servicio sin perder centavos", () => {
    expect(splitWithinBalances(100, [40, 60])).toEqual([40, 60]);
    expect(splitWithinBalances(100.01, [40, 60])).toBeNull();
    expect(splitWithinBalances(0.01, [0, 1, 1])).toEqual([0, 0.01, 0]);
    expect(splitWithinBalances(10, [0, 20])).toEqual([0, 10]);
  });

  it("respeta pagos de alcance limitado aunque se invierta el orden de lectura", () => {
    const receipts = [
      { amount: 100, serviceIds: [1, 2] },
      { amount: 100, serviceIds: [1] },
    ];
    for (const ordered of [receipts, [...receipts].reverse()]) {
      const result = reconcileCustomer({
        services: [
          { id_service: 1, sale_price: 100 },
          { id_service: 2, sale_price: 100 },
        ],
        manual: false,
        bookingSaleMode: false,
        receipts: ordered,
        selectedServiceIds: [2],
      });
      expect(result.rows.map((r) => r.paid)).toEqual([100, 100]);
      expect(result.remaining.ARS).toBe(0);
    }
  });

  it("separa el excedente en la moneda acreditada y limita la imputación manual al importe aplicado", () => {
    const result = reconcileCustomer({
      services: [
        { id_service: 1, currency: "USD", sale_price: 100 },
        { id_service: 2, currency: "ARS", sale_price: 10 },
      ],
      manual: true,
      bookingSaleMode: false,
      receipts: [
        {
          id_receipt: 1,
          payments: [{ amount: 120000, payment_currency: "ARS" }],
          service_allocations: [
            {
              service_id: 1,
              service_currency: "USD",
              amount_service: 120,
              amount_payment: 120000,
              payment_currency: "ARS",
            },
          ],
          credit_excess_by_currency: { USD: 20 },
        },
      ],
    });
    expect(result.rows.map((r) => r.paid)).toEqual([100, 0]);
    expect(result.remaining).toMatchObject({ USD: 0, ARS: 10 });
  });

  it("no convierte a pago el saldo que se agrega en la moneda de origen", () => {
    const result = reconcileCustomer({
      services: [{ id_service: 1, currency: "USD", sale_price: 120 }],
      manual: false,
      bookingSaleMode: true,
      bookingSaleTotals: { USD: 120 },
      receipts: [
        {
          amount: 120000,
          amount_currency: "ARS",
          base_amount: 120,
          base_currency: "USD",
          payments: [
            { amount: 100000, payment_currency: "ARS" },
            { amount: 20000, payment_currency: "ARS" },
          ],
          credit_added_by_currency: { ARS: 20000 },
        },
      ],
    });
    expect(result.remaining.USD).toBe(20);
  });

  it("separa el costo de los vencimientos y advierte monedas fuera de la planilla", () => {
    for (const status of ["PENDIENTE", "CANCELADO"]) {
      const data = calculateBookingAmounts(
        {
          services: [
            { id_service: 1, currency: "ARS", cost_price: 100, sale_price: 0 },
            { id_service: 2, currency: "EUR", sale_price: 200 },
          ],
          Receipt: [],
          OperatorDue: [{ service_id: 1, currency: "ARS", amount: 20, status }],
        },
        false,
        "auto",
      );
      expect(data.excludedCurrencies).toEqual(["EUR"]);
      expect(data.scheduled.ARS).toBe(status === "PENDIENTE" ? 20 : 0);
      expect(unpaidCost(data.cost, data.operatorPaid).ARS).toBe(100);
    }
  });

  it("un borrador grupal vacío no reemplaza las asignaciones y un total válido sí", () => {
    for (const sale_totals of [{}, { USD: 0 }, { USD: "" }]) {
      expect(
        readPassengerSaleConfig({
          payload: { use_sale_total_override: true, sale_totals },
        }).useSaleTotalOverride,
      ).toBe(false);
    }
    expect(
      readPassengerSaleConfig({
        payload: {
          use_sale_total_override: true,
          sale_totals: { ARS: "2.475.600,00" },
        },
      }),
    ).toEqual({
      useSaleTotalOverride: true,
      saleTotals: { ARS: 2475600 },
    });
  });
});

describe("Cuentas corrientes por línea del recibo", () => {
  it("consulta cada moneda por separado y respeta al titular aunque haya una respuesta anterior", () => {
    const a = { client_id: 8, operator_id: null, payment_currency: "ARS" };
    const b = { ...a, payment_currency: "USD" };
    const rows = [
      { ...a, currency: "ARS", id_credit_account: 1, balance: "123.50" },
      { ...b, currency: "USD", id_credit_account: 2 },
      { ...b, currency: "USD", id_credit_account: 3, enabled: false },
      { ...b, currency: "USD", id_credit_account: 4, client_id: 9 },
      {
        ...b,
        currency: "USD",
        id_credit_account: 5,
        operator_id: 8,
        client_id: null,
      },
    ];
    expect(accountsForQuery(creditAccountQuery(a), rows)).toMatchObject([
      { id_credit_account: 1, balance: 123.5 },
    ]);
    expect(accountsForQuery(creditAccountQuery(b), rows)).toMatchObject([
      { id_credit_account: 2 },
    ]);
    expect(
      accountsForQuery(
        creditAccountQuery({ ...b, operator_id: 8, client_id: null }),
        rows,
      ),
    ).toMatchObject([{ id_credit_account: 5 }]);
  });
  it("conserva las opciones del mismo titular sin elegir entre dos cuentas habilitadas", () => {
    const line = { client_id: 14, operator_id: null, payment_currency: "usd" };
    const rows = [1, 2].map((id) => ({
      id_credit_account: id,
      client_id: 14,
      currency: "USD",
    }));
    expect(accountsForQuery(creditAccountQuery(line), rows)).toHaveLength(2);
    expect(creditAccountQuery({ ...line, client_id: null })).toBe("");
  });
});
