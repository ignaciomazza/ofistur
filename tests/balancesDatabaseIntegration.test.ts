import React from "react";
import { encodeReceiptPdfItemsPayload } from "@/utils/receipts/pdfItemsPayload";
import { Writable } from "node:stream";
import { finished } from "node:stream/promises";
import {
  calculateBookingAmounts,
  type BookingFinancialInput,
} from "@/app/balances/bookingAmounts";

import { randomUUID } from "node:crypto";
import { PrismaClient, Prisma } from "@prisma/client";
import { SignJWT } from "jose";
import type { NextApiHandler, NextApiRequest, NextApiResponse } from "next";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const databaseUrl = process.env.OFISTUR_BALANCES_INTEGRATION_DATABASE_URL;
const secret = "ofistur-balances-integration-only";

async function call(
  handler: NextApiHandler,
  token: string,
  query: NextApiRequest["query"] = {},
  method = "GET",
  body?: unknown,
) {
  const result: { status: number; body?: unknown } = { status: 200 };
  const res = {
    status(code: number) {
      result.status = code;
      return this;
    },
    json(value: unknown) {
      result.body = JSON.parse(JSON.stringify(value));
    },
    setHeader() {},
    end() {},
  } as unknown as NextApiResponse;
  await handler(
    {
      method,
      query,
      body,
      cookies: { token },
      headers: {},
    } as unknown as NextApiRequest,
    res,
  );
  return result;
}

describe.skipIf(!databaseUrl)("recibos y saldos con PostgreSQL local", () => {
  let db: PrismaClient;
  const agencyIds: number[] = [];
  const renderedServices = vi.fn();
  let agencyId: number,
    userId: number,
    clientId: number,
    operatorId: number,
    method: number;
  let token: string, foreign: string, seller: string;
  let receipts: NextApiHandler,
    receiptById: NextApiHandler,
    bookings: NextApiHandler,
    services: NextApiHandler,
    pdf: NextApiHandler;

  async function createAgency() {
    const agency = await db.agency.create({
      data: {
        name: "Saldos local",
        legal_name: "Saldos local",
        tax_id: randomUUID(),
        transfer_fee_pct: 0,
      },
    });
    agencyIds.push(agency.id_agency);
    return agency.id_agency;
  }

  async function createUser(agency: number, internalId: number, role: string) {
    const { id_user } = await db.user.create({
      data: {
        id_agency: agency,
        agency_user_id: internalId,
        role,
        first_name: role,
        last_name: "Local",
        email: `${randomUUID()}@example.test`,
        password: "fixture",
      },
    });
    const token = await new SignJWT({ id_user, id_agency: agency, role })
      .setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode(secret));
    return { id: id_user, token };
  }

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (
      url.protocol !== "postgresql:" ||
      url.hostname !== "127.0.0.1" ||
      url.search ||
      url.href !== process.env.DATABASE_URL ||
      url.pathname !== "/ofistur_balances_test"
    ) {
      throw new Error("Use the dedicated local database ofistur_balances_test");
    }
    vi.stubEnv("JWT_SECRET", secret);
    db = new PrismaClient({ datasources: { db: { url: url.href } } });
    vi.doMock("@/lib/prisma", () => ({ default: db, Prisma }));
    vi.stubGlobal("React", React);
    receipts = (await import("@/pages/api/receipts")).default;
    receiptById = (await import("@/pages/api/receipts/[id]")).default;
    bookings = (await import("@/pages/api/bookings")).default;
    services = (await import("@/pages/api/services")).default;
    vi.doMock("@react-pdf/renderer", async () => {
      const renderer = await vi.importActual<
        typeof import("@react-pdf/renderer")
      >("@react-pdf/renderer");
      return {
        ...renderer,
        renderToStream: (
          document: Parameters<typeof renderer.renderToStream>[0],
        ) => {
          renderedServices((document.props as { services?: unknown }).services);
          return renderer.renderToStream(document);
        },
      };
    });
    pdf = (await import("@/pages/api/receipts/[id]/pdf")).default;
    agencyId = await createAgency();
    const owner = await createUser(agencyId, 1, "gerente");
    userId = owner.id;
    token = owner.token;
    seller = (await createUser(agencyId, 2, "vendedor")).token;
    foreign = (await createUser(await createAgency(), 1, "gerente")).token;
    const client = await db.client.create({
      data: {
        id_agency: agencyId,
        id_user: userId,
        first_name: "Test",
        last_name: "Local",
        phone: "",
        nationality: "AR",
        gender: "",
      },
    });
    clientId = client.id_client;
    operatorId = (
      await db.operator.create({
        data: {
          id_agency: agencyId,
          agency_operator_id: 1,
          name: "Operador local",
        },
      })
    ).id_operator;
    method = (
      await db.financePaymentMethod.create({
        data: {
          id_agency: agencyId,
          agency_finance_payment_method_id: 1,
          name: "Efectivo",
          code: "cash",
        },
      })
    ).id_method;
    await db.serviceCalcConfig.create({
      data: {
        id_agency: agencyId,
        agency_service_calc_config_id: 1,
        booking_access_rules: { receipt_service_selection_mode: "optional" },
      },
    });
  });

  afterAll(async () => {
    if (!db) return;
    try {
      const where = { id_agency: { in: agencyIds } };
      await db.investment.deleteMany({ where });
      await db.receipt.deleteMany({ where });
      await db.booking.deleteMany({ where });
      await db.agency.deleteMany({ where });
    } finally {
      await db.$disconnect();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  async function seed(
    number: number,
    lines: [string, number, number?][],
    overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
  ) {
    const date = new Date("2026-12-01T12:00:00Z");
    const booking = await db.booking.create({
      data: {
        agency_booking_id: number,
        id_agency: agencyId,
        id_user: userId,
        titular_id: clientId,
        pax_count: 1,
        status: "Abierta",
        clientStatus: "Pendiente",
        operatorStatus: "Pendiente",
        details: "Local",
        invoice_type: "",
        departure_date: date,
        return_date: date,
        ...overrides,
      },
    });
    const entries = await db.service.createManyAndReturn({
      data: lines.map(([currency, sale_price, cost_price], i) => ({
        currency,
        sale_price,
        cost_price: cost_price ?? 10,
        type: "Traslado",
        description: "Trayecto " + (i + 1),
        destination: "Prueba",
        reference: "",
        id_agency: agencyId,
        id_operator: operatorId,
        booking_id: booking.id_booking,
        departure_date: date,
        return_date: date,
      })),
    });
    const ids = entries
      .sort((a, b) => a.id_service - b.id_service)
      .map((s) => s.id_service);
    return {
      id: booking.id_booking,
      ids,
      booking: { id_booking: booking.id_booking },
    };
  }

  function payment(amount: number, code = "ARS") {
    return {
      concept: "Prueba",
      amountString: "importe",
      amountCurrency: code,
      payments: [{ amount, payment_currency: code, payment_method_id: method }],
    };
  }
  async function create(body: unknown) {
    const res = await call(receipts, token, {}, "POST", body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (
      res.body as { receipt: { id_receipt: number; serviceIds: number[] } }
    ).receipt;
  }
  async function list(id: number, q = "") {
    const res = await call(bookings, token, { includeOperatorDues: "1", q });
    expect(res.status).toBe(200);
    const item = (
      res.body as { items: (BookingFinancialInput & { id_booking: number })[] }
    ).items.find((b) => b.id_booking === id);
    expect(item).toBeDefined();
    return calculateBookingAmounts(item!, false, "auto");
  }
  async function pending(id: number) {
    const res = await call(services, token, { bookingId: String(id) });
    expect(res.status).toBe(200);
    return (
      res.body as {
        services: { pending_amount: number; paid_amount: number }[];
      }
    ).services;
  }

  it.each(["PATCH", "PUT"])(
    "conserva los precios e intereses al cambiar de modo con %s",
    async (method) => {
      const update = (await import("@/pages/api/bookings/[id]")).default;
      const { id, ids } = await seed(method === "PATCH" ? 950 : 951, [
        ["ARS", 1200],
        ["USD", 200],
      ]);
      const service = { where: { id_service: ids[0] } };
      const original = {
        sale_price: 1200,
        card_interest: 121,
        card_interest_21: 21,
        taxableCardInterest: 100,
        vatOnCardInterest: 21,
        cost_price: 10,
      };
      await db.service.update({ ...service, data: original });
      const save = async (changes: Record<string, unknown>) => {
        const result = await call(update, token, { id: String(id) }, method, {
          ...(method === "PUT"
            ? {
                clientStatus: "Pendiente",
                operatorStatus: "Pendiente",
                status: "Abierta",
                details: "Local",
                invoice_type: "B",
                titular_id: clientId,
                departure_date: "2026-12-01",
                return_date: "2026-12-01",
              }
            : {}),
          ...changes,
        });
        expect(result.status, JSON.stringify(result.body)).toBe(200);
        expect(await db.service.findUniqueOrThrow(service)).toMatchObject(
          original,
        );
      };
      try {
        await save({ use_booking_sale_total_override: true });
        expect((await list(id)).saleNoInt).toEqual({ ARS: 1200, USD: 200 });
        await save({ sale_totals: { ARS: " " } });
        expect((await list(id)).saleNoInt).toEqual({ ARS: 1200, USD: 200 });
        await save({ sale_totals: { ARS: 0 } });
        expect((await list(id)).saleNoInt).toEqual({ ARS: 0, USD: 0 });
        await save({ sale_totals: { USD: 250 } });
        expect((await list(id)).saleWithInt).toEqual({ ARS: 0, USD: 250 });
        await save({ use_booking_sale_total_override: false });
        expect((await list(id)).saleWithInt).toEqual({ ARS: 1321, USD: 200 });
      } finally {
        await db.booking.delete({
          where: { id_booking: id, id_agency: agencyId },
        });
      }
    },
  );

  it("reparte entre todos los destinatarios antes de buscar y respeta el total desactivado", async () => {
    const panel = (await import("@/pages/api/clients/panel")).default;
    const companion = await db.client.create({
      data: {
        id_agency: agencyId,
        id_user: userId,
        first_name: "Invitado",
        last_name: "Acompanante",
        phone: "",
        nationality: "AR",
        gender: "",
      },
    });
    const { booking, ids } = await seed(90, [["ARS", 100]], {
      use_booking_sale_total_override: false,
      sale_totals: { ARS: 300 },
      clients: { connect: { id_client: companion.id_client } },
    });
    await create({
      ...payment(40),
      booking,
      serviceIds: ids,
      clientIds: [clientId, companion.id_client],
    });
    async function read(q: string) {
      const r = await call(panel, token, { q });
      expect(r.status).toBe(200);
      return (
        r.body as {
          items: Array<{
            summary: {
              bookings: {
                received_amounts: { ARS: number };
                sale_amounts: { ARS: number };
              };
            };
          }>;
        }
      ).items.map((i) => i.summary.bookings);
    }
    expect((await read("")).map((x) => x.received_amounts.ARS)).toEqual([
      20, 20,
    ]);
    expect((await read("Test"))[0]).toMatchObject({
      received_amounts: { ARS: 20 },
      sale_amounts: { ARS: 100 },
    });
    expect((await read("Invitado"))[0].received_amounts.ARS).toBe(20);
  });

  it("evita duplicar cobros con dos operadores, reintentos y solicitudes ya eliminadas", async () => {
    const { booking, ids } = await seed(91, [["ARS", 100]]);
    const body = {
      ...payment(60),
      booking,
      serviceIds: ids,
      request_key: randomUUID(),
    };
    const send = (data: unknown) => call(receipts, token, {}, "POST", data);
    const same = await Promise.all([send(body), send(body)]);
    expect(same.map((x) => x.status).sort()).toEqual([200, 201]);
    expect((await send({ ...body, concept: "Cambio" })).status).toBe(409);
    const next = { ...body, ...payment(40) };
    const different = await Promise.all([
      send({ ...next, request_key: randomUUID() }),
      send({ ...next, request_key: randomUUID() }),
    ]);
    expect(different.map((x) => x.status).sort()).toEqual([201, 400]);
    const id = (same[0].body as { receipt: { id_receipt: number } }).receipt
      .id_receipt;
    expect(
      (await call(receiptById, token, { id: String(id) }, "DELETE")).status,
    ).toBe(204);
    expect((await send(body)).status).toBe(409);
  });

  it("no permite cobrar dos veces un remanente no imputado ni al vincular un recibo suelto", async () => {
    const { booking, ids, id } = await seed(92, [
      ["ARS", 40],
      ["ARS", 60],
    ]);
    await create({
      ...payment(100),
      booking,
      serviceIds: ids,
      serviceAllocations: [
        { service_id: ids[0], amount_service: 40, service_currency: "ARS" },
      ],
    });
    expect((await list(id)).debt.ARS).toBe(0);
    expect((await pending(id)).map((s) => s.pending_amount)).toEqual([0, 0]);
    const scope = { booking, serviceIds: [ids[1]] };
    expect(
      (await call(receipts, token, {}, "POST", { ...payment(60), ...scope }))
        .status,
    ).toBe(400);
    const loose = await create(payment(60));
    expect(
      (
        await call(
          receiptById,
          token,
          { id: String(loose.id_receipt) },
          "PATCH",
          scope,
        )
      ).status,
    ).toBe(400);
  });

  it("guarda el contravalor y reconoce la parte no convertida sin inventar cotizaciones", async () => {
    const { booking, ids, id } = await seed(93, [
      ["USD", 1],
      ["ARS", 750],
    ]);
    const allocation = {
      service_id: ids[0],
      amount_service: 0.5,
      service_currency: "USD",
      amount_payment: 750,
      payment_currency: "ARS",
      fx_rate: 1500,
    };
    const body = {
      ...payment(1500),
      booking,
      serviceAllocations: [allocation],
    };
    expect(
      (
        await call(receipts, token, {}, "POST", {
          ...body,
          serviceIds: [ids[0]],
        })
      ).status,
    ).toBe(400);
    const r = await create({ ...body, serviceIds: ids });
    const stored = await db.receiptServiceAllocation.findFirstOrThrow({
      where: { receipt_id: r.id_receipt },
    });
    expect([
      Number(stored.fx_rate),
      stored.payment_currency,
      Number(stored.amount_payment),
    ]).toEqual([1500, "ARS", 750]);
    expect((await list(id)).debt).toEqual({ USD: 0.5, ARS: 0 });
    expect(
      (
        await call(
          receiptById,
          token,
          { id: String(r.id_receipt) },
          "PATCH",
          payment(1500),
        )
      ).status,
    ).toBe(200);
    expect((await list(id)).paid).toEqual({ USD: 0.5, ARS: 750 });
  });

  it("concilia crédito, cambios, reintentos y anulación en la transacción del recibo", async () => {
    const { booking, ids } = await seed(94, [["ARS", 100]]);
    const body = {
      ...payment(120),
      booking,
      serviceIds: ids,
      allow_client_credit_excess: true,
      clientIds: [clientId],
      client_credit_client_id: clientId,
      request_key: randomUUID(),
    };
    const r = await create(body);
    const query = { id: String(r.id_receipt) };
    const where = { id_agency: agencyId, client_id: clientId, currency: "ARS" };
    const account = () => db.creditAccount.findFirstOrThrow({ where });
    expect((await call(receipts, token, {}, "POST", body)).status).toBe(200);
    expect(Number((await account()).balance)).toBe(20);
    const oldClient = (await import("@/pages/api/credit/entry")).default;
    const second = await call(oldClient, token, {}, "POST", {
      amount: 20,
      client_id: clientId,
      receipt_id: r.id_receipt,
      doc_type: "receipt",
      reference: "REC-" + r.id_receipt,
      concept: "Prueba (excedente a cuenta corriente pax)",
      currency: "ARS",
      booking_id: booking.id_booking,
    });
    expect(second.status).toBe(200);
    expect(Number((await account()).balance)).toBe(20);
    // Misma marca que usan los recibos de agencias anteriores a la migración.
    await db.creditEntry.updateMany({
      where: { receipt_id: r.id_receipt },
      data: { reference: "REC-" + r.id_receipt },
    });
    const entry = await db.creditEntry.findFirstOrThrow({
      where: { receipt_id: r.id_receipt },
    });
    const updateEntry = (await import("@/pages/api/credit/entry/[id]")).default;
    expect(
      (
        await call(updateEntry, token, { id: String(entry.id_entry) }, "PUT", {
          amount: 1,
        })
      ).status,
    ).toBe(409);
    expect((await list(booking.id_booking)).paid.ARS).toBe(100);
    for (const amount of [110, 110, 100]) {
      const edited = await call(
        receiptById,
        token,
        query,
        "PATCH",
        payment(amount),
      );
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(Number((await account()).balance)).toBe(amount - 100);
      expect((await list(booking.id_booking)).paid.ARS).toBe(100);
    }
    expect((await call(receiptById, token, query, "DELETE")).status).toBe(204);
    expect(Number((await account()).balance)).toBe(0);
    const line = {
      amount: 20,
      payment_currency: "ARS",
      payment_method_id: 999000001,
      client_id: clientId,
      credit_account_id: (await account()).id_credit_account,
      client_credit_mode: "DEBIT",
    };
    const pay = {
      ...payment(20),
      booking,
      serviceIds: ids,
      clientIds: [clientId],
      payments: [line],
    };
    const failed = await call(receipts, token, {}, "POST", {
      ...pay,
      payments: [{ ...line, client_id: clientId + 1 }],
    });
    expect(failed.status).toBe(400);
    expect(
      await db.receipt.count({
        where: { bookingId_booking: booking.id_booking },
      }),
    ).toBe(0);
    const credit = await create(pay);
    expect(Number((await account()).balance)).toBe(-20);
    const q = { id: String(credit.id_receipt) };
    expect(
      (
        await call(receiptById, token, q, "PATCH", {
          ...payment(10),
          payments: [{ ...line, amount: 10 }],
        })
      ).status,
    ).toBe(200);
    expect(Number((await account()).balance)).toBe(-10);
    expect((await call(receiptById, token, q, "DELETE")).status).toBe(204);
    expect(Number((await account()).balance)).toBe(0);
  });

  it("informa el saldo por paquete y evita sumar pesos y dólares", async () => {
    const { booking, id, ids } = await seed(
      95,
      [
        ["USD", 0],
        ["ARS", 0],
      ],
      {
        use_booking_sale_total_override: true,
        sale_totals: { USD: 9200, ARS: 500 },
      },
    );
    await create({ ...payment(3000, "USD"), booking, serviceIds: [ids[0]] });
    const r = await call(bookings, token, {});
    expect(
      (r.body as { items: { id_booking: number }[] }).items.find(
        (b) => b.id_booking === id,
      ),
    ).toMatchObject({
      totalSale: null,
      debt: null,
      sale_by_currency: { USD: 9200, ARS: 500 },
      paid_by_currency: { USD: 3000 },
      debt_by_currency: { USD: 6200, ARS: 500 },
    });
  });

  it("revalida la selección al editar y preserva la referencia elegida en un paquete", async () => {
    const { booking, ids } = await seed(96, [
      ["ARS", 100],
      ["ARS", 40],
    ]);
    const r = await create({ ...payment(80), booking, serviceIds: [ids[0]] });
    const query = { id: String(r.id_receipt) };
    const edit = (amount: number) =>
      call(receiptById, token, query, "PATCH", {
        ...payment(amount),
        booking,
        serviceIds: [ids[1]],
      });
    expect((await edit(80)).status).toBe(400);
    expect((await edit(40)).status).toBe(200);
    expect(
      (
        await db.receipt.findUniqueOrThrow({
          where: { id_receipt: r.id_receipt },
        })
      ).serviceIds,
    ).toEqual([ids[1]]);
    const pkg = await seed(
      97,
      [
        ["ARS", 0],
        ["ARS", 0],
      ],
      { use_booking_sale_total_override: true, sale_totals: { ARS: 100 } },
    );
    const selected = await create({
      ...payment(100),
      booking: pkg.booking,
      serviceIds: [pkg.ids[1]],
    });
    expect(selected.serviceIds).toEqual([pkg.ids[1]]);
    expect((await list(pkg.id)).debt.ARS).toBe(0);
  });

  it("no traslada un excedente al servicio siguiente sin autorización", async () => {
    const { booking, ids, id } = await seed(98, [
      ["ARS", 100],
      ["ARS", 100],
    ]);
    const serviceAllocations = [
      { service_id: ids[0], amount_service: 40, service_currency: "ARS" },
    ];
    const over = await call(receipts, token, {}, "POST", {
      ...payment(150),
      booking,
      serviceIds: [ids[0]],
      serviceAllocations,
    });
    expect(over.status).toBe(400);
    await create({ ...payment(100), booking, serviceIds: [ids[0]] });
    await create({ ...payment(100), booking, serviceIds: ids });
    expect((await list(id)).customerByService.map((s) => s.paid)).toEqual([
      100, 100,
    ]);
    expect(
      (
        await call(receipts, token, {}, "POST", {
          ...payment(50),
          booking,
          serviceIds: [ids[1]],
        })
      ).status,
    ).toBe(400);
  });

  it("al quitar la conversión en una edición vuelve a aplicar la moneda de caja", async () => {
    const { booking, ids, id } = await seed(99, [
      ["ARS", 1500],
      ["USD", 1],
    ]);
    const body = { ...payment(1500), booking, serviceIds: ids };
    const receipt = await create({
      ...body,
      base_currency: "USD",
      base_amount: 1,
      counter_currency: "ARS",
      counter_amount: 1500,
    });
    expect((await list(id)).debt).toEqual({ ARS: 1500, USD: 0 });
    const result = await call(
      receiptById,
      token,
      { id: String(receipt.id_receipt) },
      "PATCH",
      {
        ...body,
        base_currency: null,
        base_amount: null,
        counter_currency: null,
        counter_amount: null,
      },
    );
    expect(result.status).toBe(200);
    expect((await list(id)).debt).toEqual({ ARS: 0, USD: 1 });
  });

  it("separa ARS y USD al crear, editar, borrar y vincular un recibo independiente", async () => {
    const { id, ids, booking } = await seed(4, [
      ["USD", 1674.25],
      ["USD", 2925.75],
      ["ARS", 163080],
    ]);
    for (const amount of [1800, 1500, 1300]) {
      await create({
        ...payment(amount, "USD"),
        booking,
        serviceIds: amount === 1500 ? ids : ids.slice(0, 2),
      });
    }
    expect((await pending(id)).map((s) => s.pending_amount)).toEqual([
      0, 0, 163080,
    ]);
    const body = { ...payment(163080), booking, serviceIds: [ids[2]] };
    const r = await create(body);
    const query = { id: String(r.id_receipt) };
    expect((await list(id)).debt).toEqual({ USD: 0, ARS: 0 });
    expect(
      (await call(receiptById, token, query, "PATCH", payment(163081))).status,
    ).toBe(400);
    expect(
      (await call(receiptById, token, query, "PATCH", payment(163000))).status,
    ).toBe(200);
    expect((await list(id)).debt.ARS).toBe(80);
    expect((await call(receiptById, token, query, "DELETE")).status).toBe(204);
    expect((await list(id)).debt.ARS).toBe(163080);
    const standalone = await create(payment(163080));
    const attached = await call(
      receiptById,
      token,
      { id: String(standalone.id_receipt) },
      "PATCH",
      { booking, serviceIds: [ids[2]] },
    );
    expect(attached.status, JSON.stringify(attached.body)).toBe(200);
    expect((await list(id)).debt.ARS).toBe(0);
  });

  it("lee venta local y pagos de operador en búsqueda y listado sin cruzar agencias", async () => {
    const { id, ids, booking } = await seed(
      469,
      [
        ["ARS", 0, 9500],
        ["USD", 0, 2072.94],
      ],
      {
        use_booking_sale_total_override: true,
        sale_totals: { ARS: 2231600, USD: 2400 },
      },
    );
    await create({ ...payment(2231600), booking });
    await create({
      ...payment(3692400),
      base_currency: "USD",
      base_amount: 2400,
      booking,
    });
    for (const category of ["Operadores", "Publicidad"]) {
      await db.investment.create({
        data: {
          id_agency: agencyId,
          category,
          description: "Local",
          amount: 200,
          currency: "ARS",
          booking_id: id,
          created_by: userId,
          operator_id: operatorId,
          allocations: {
            create: {
              service_id: ids[0],
              booking_id: id,
              amount_service: 200,
              amount_payment: 200,
              payment_currency: "ARS",
              service_currency: "ARS",
            },
          },
        },
      });
    }
    for (const q of ["", "469"]) {
      const amounts = await list(id, q);
      expect(amounts.debt).toEqual({ ARS: 0, USD: 0 });
      expect(amounts.operatorPaid).toEqual({ ARS: 200, USD: 0 });
      expect(amounts.operatorDebt).toEqual({ ARS: 9300, USD: 2072.94 });
    }
    expect((await pending(id)).map((s) => s.pending_amount)).toEqual([0, 0]);
    expect(
      (await call(bookings, foreign, { includeOperatorDues: "1" })).body,
    ).toMatchObject({ items: [] });
    expect(
      (await call(bookings, seller, { includeOperatorDues: "1" })).status,
    ).toBe(403);
    expect(
      (await call(services, foreign, { bookingId: String(id) })).status,
    ).toBe(404);
  });

  it("aplica la retención una vez y genera el PDF de una sola imputación entre 43 servicios", async () => {
    const { id, ids, booking } = await seed(
      459,
      Array.from({ length: 43 }, (_, i) => ["ARS", i === 1 ? 217200 : 720000]),
    );
    const body = {
      ...payment(209568.2),
      booking,
      serviceIds: ids,
      payments: [
        {
          amount: 209568.2,
          payment_currency: "ARS",
          payment_method_id: method,
          fee_amount: 7631.8,
          fee_mode: "FIXED",
          fee_value: 7631.8,
        },
      ],
      serviceAllocations: [
        { service_id: ids[1], amount_service: 217200, service_currency: "ARS" },
      ],
    };
    const r = await create(body);
    expect(r.serviceIds).toHaveLength(43);
    const data = await list(id);
    expect(data.paid.ARS).toBe(217200);
    expect(data.customerByService.filter((row) => row.paid)).toMatchObject([
      { id: ids[1], paid: 217200 },
    ]);
    expect((await pending(id)).filter((s) => s.paid_amount)).toMatchObject([
      { pending_amount: 0, paid_amount: 217200 },
    ]);
    expect((await call(receipts, token, {}, "POST", body)).status).toBe(400);
    await renderReceipt(r.id_receipt);
    expect(renderedServices).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: ids[1], description: "Trayecto 2" }),
    ]);
    const custom = "Detalle cargado por la agencia";
    await db.receipt.update({
      where: { id_receipt: r.id_receipt },
      data: {
        currency: encodeReceiptPdfItemsPayload({
          paymentDetail: "Caja",
          enabled: true,
          items: [{ description: custom }],
        }),
      },
    });
    await renderReceipt(r.id_receipt);
    expect(renderedServices).toHaveBeenLastCalledWith([
      expect.objectContaining({ description: custom }),
    ]);
  });

  async function renderReceipt(receiptId: number) {
    const chunks: Buffer[] = [];
    const output = Object.assign(
      new Writable({
        write(chunk, _, done) {
          chunks.push(Buffer.from(chunk));
          done();
        },
      }),
      {
        statusCode: 200,
        setHeader: vi.fn(),
        status(code: number) {
          this.statusCode = code;
          return this;
        },
      },
    );
    await pdf(
      {
        method: "GET",
        cookies: { token },
        headers: {},
        query: { id: String(receiptId) },
      } as unknown as NextApiRequest,
      output as unknown as NextApiResponse,
    );
    await finished(output);
    expect(output.statusCode).toBe(200);
    const bytes = Buffer.concat(chunks);
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(5000);
  }

  it("no bloquea pesos ni genera crédito nuevo por un excedente previo en USD", async () => {
    const { id, booking, ids } = await seed(30, [
      ["ARS", 300],
      ["USD", 150],
    ]);
    await create({ ...payment(150, "USD"), booking, serviceIds: [ids[1]] });
    await db.service.update({
      where: { id_service: ids[1] },
      data: { sale_price: 100 },
    });
    await create({ ...payment(300), booking });
    expect((await list(id)).debt).toEqual({ ARS: 0, USD: -50 });
  });

  it.each(["required", "optional", "booking"])(
    "respeta la selección %s en combinación con venta manual e interés",
    async (selection) => {
      const position = ["required", "optional", "booking"].indexOf(selection);
      const { id, booking, ids } = await seed(
        40 + position,
        [
          ["ARS", 100],
          ["ARS", 200],
        ],
        { use_booking_sale_total_override: false, sale_totals: { ARS: 900 } },
      );
      await db.service.update({
        where: { id_service: ids[0] },
        data: { card_interest: 20 },
      });
      const configure = async (mode: string, global: boolean, rule: string) =>
        db.serviceCalcConfig.update({
          where: { id_agency: agencyId },
          data: {
            billing_breakdown_mode: mode,
            use_booking_sale_total: global,
            booking_access_rules: { receipt_service_selection_mode: rule },
          },
        });
      try {
        await configure("manual", true, selection);
        expect((await pending(id)).map((s) => s.pending_amount)).toEqual([
          100, 200,
        ]);
        const scoped = selection === "optional" ? [] : [ids[0]];
        if (selection === "required")
          expect(
            (
              await call(receipts, token, {}, "POST", {
                ...payment(100),
                booking,
              })
            ).status,
          ).toBe(400);
        const max = selection === "required" ? 100 : 300;
        expect(
          (
            await call(receipts, token, {}, "POST", {
              ...payment(max + 1),
              booking,
              serviceIds: scoped,
            })
          ).status,
        ).toBe(400);
        const r = await create({
          ...payment(max),
          booking,
          serviceIds: scoped,
        });
        expect([...r.serviceIds].sort((a, b) => a - b)).toEqual(
          selection === "required" ? [ids[0]] : ids,
        );
        expect((await pending(id)).map((s) => s.pending_amount)).toEqual([
          0,
          selection === "required" ? 200 : 0,
        ]);
        await configure("auto", true, selection);
        const total = (await pending(id)).reduce(
          (n, s) => n + s.pending_amount,
          0,
        );
        expect(total).toBeCloseTo(320 - max);
      } finally {
        await configure("auto", false, "optional");
      }
    },
  );

  describe("Separación entre el cobro y el excedente del pasajero", () => {
    it("revierte recibo, crédito y cuotas en conjunto y protege el pago al editar", async () => {
      const { booking, id, ids } = await seed(876, [["ARS", 100]]);
      const { id_payment } = await db.clientPayment.create({
        data: {
          id_agency: agencyId,
          booking_id: id,
          client_id: clientId,
          amount: 100,
          currency: "ARS",
          due_date: new Date(),
        },
      });
      const body = {
        ...payment(90),
        booking,
        serviceIds: ids,
        clientIds: [clientId],
        settle_payment_ids: [id_payment],
        request_key: randomUUID(),
      };
      const res = await call(receipts, token, {}, "POST", body);
      expect(res.status).toBe(400);
      expect(await db.receipt.count({ where: { bookingId_booking: id } })).toBe(
        0,
      );
      const valid = {
        ...body,
        ...payment(120),
        allow_client_credit_excess: true,
        client_credit_client_id: clientId,
      };
      const record = await create(valid);
      const replay = await call(receipts, token, {}, "POST", valid);
      expect(replay.body).toMatchObject({
        installments_settled: true,
        replayed: true,
      });
      const query = { id: String(record.id_receipt) };
      expect(
        (await call(receiptById, token, query, "PATCH", payment(90))).status,
      ).toBe(409);
      expect((await list(id)).paid.ARS).toBe(100);
      expect(
        await db.clientPayment.count({
          where: { receipt_id: record.id_receipt, status: "PAGADA" },
        }),
      ).toBe(1);
      expect((await call(receiptById, token, query, "DELETE")).status).toBe(
        204,
      );
    });

    it("Agregar aumenta la cuenta del pax sin saldar otro servicio ni generar un segundo excedente", async () => {
      const { booking, id, ids } = await seed(877, [["ARS", 100]]);
      const account = await db.creditAccount.findFirstOrThrow({
        where: { id_agency: agencyId, client_id: clientId, currency: "ARS" },
      });
      const record = await create({
        ...payment(110),
        booking,
        serviceIds: ids,
        clientIds: [clientId],
        payments: [
          ...payment(80).payments,
          {
            payment_method_id: 999000001,
            client_id: clientId,
            credit_account_id: account.id_credit_account,
            client_credit_mode: "CREDIT",
            amount: 30,
            payment_currency: "ARS",
          },
        ],
        allow_client_credit_excess: true,
        client_credit_client_id: clientId,
      });
      expect((await list(id)).paid.ARS).toBe(80);
      expect(
        await db.creditEntry.count({
          where: { receipt_id: record.id_receipt },
        }),
      ).toBe(1);
      expect((await pending(id))[0].pending_amount).toBe(20);
      expect(
        (
          await call(
            receiptById,
            token,
            { id: String(record.id_receipt) },
            "DELETE",
          )
        ).status,
      ).toBe(204);
    });

    it("liquida cuotas una sola vez por el importe aplicado y las reabre al anular", async () => {
      const { booking, id, ids } = await seed(875, [["ARS", 100]]);
      const { id_receipt: receiptId } = await create({
        ...payment(120),
        booking,
        serviceIds: ids,
        clientIds: [clientId],
        allow_client_credit_excess: true,
        client_credit_client_id: clientId,
      });
      const settle = (await import("@/pages/api/client-payments/settle"))
        .default;
      const installment = async (amount: number) =>
        (
          await db.clientPayment.create({
            data: {
              id_agency: agencyId,
              booking_id: id,
              client_id: clientId,
              amount,
              currency: "ARS",
              due_date: new Date(),
            },
          })
        ).id_payment;
      const pay = (...paymentIds: number[]) =>
        call(settle, token, {}, "POST", { receiptId, paymentIds });
      const wrong = await pay(await installment(120));
      expect(wrong.status, JSON.stringify(wrong.body)).toBe(400);
      const a = await installment(70),
        b = await installment(30),
        c = await installment(100);
      const result = await Promise.all([pay(a, b), pay(c)]);
      expect(result.map((r) => r.status).sort()).toEqual([200, 409]);
      const linked = await db.clientPayment.findMany({
        where: { receipt_id: receiptId },
      });
      expect(linked.reduce((total, row) => total + Number(row.amount), 0)).toBe(
        100,
      );
      expect(
        (await call(receiptById, token, { id: String(receiptId) }, "DELETE"))
          .status,
      ).toBe(204);
      expect(
        await db.clientPayment.count({
          where: { booking_id: id, status: "PENDIENTE", receipt_id: null },
        }),
      ).toBe(4);
    });

    it.each([false, true])(
      "mantiene disponible el crédito sin saldar dos veces el importe al ampliar la venta (paquete %s)",
      async (byBooking) => {
        const n = byBooking ? 871 : 870;
        const { id, ids, booking } = await seed(n, [["USD", 100]], {
          use_booking_sale_total_override: byBooking,
          ...(byBooking ? { sale_totals: { USD: 100 } } : {}),
        });
        const receipt = await create({
          ...payment(120, "USD"),
          booking,
          serviceIds: ids,
          clientIds: [clientId],
          allow_client_credit_excess: true,
          client_credit_client_id: clientId,
        });
        const entry = await db.creditEntry.findFirstOrThrow({
          where: {
            id_agency: agencyId,
            receipt_id: receipt.id_receipt,
            doc_type: "receipt",
          },
        });
        expect(Number(entry.amount)).toBe(20);
        const stored = await db.receipt.findUniqueOrThrow({
          where: { id_receipt: receipt.id_receipt },
        });
        expect(Number(stored.amount)).toBe(120);
        let target = ids;
        if (byBooking) {
          await db.booking.update({
            where: { id_booking: id },
            data: { sale_totals: { USD: 120 } },
          });
        } else {
          const date = new Date("2026-12-01T12:00:00Z");
          const extra = await db.service.create({
            data: {
              id_agency: agencyId,
              booking_id: id,
              id_operator: operatorId,
              sale_price: 20,
              cost_price: 8,
              currency: "USD",
              departure_date: date,
              return_date: date,
              type: "Extra",
              description: "Local",
              destination: "Local",
              reference: "",
            },
          });
          target = [extra.id_service];
        }
        const before = await list(id);
        const payWithCredit = await call(receipts, token, {}, "POST", {
          ...payment(20, "USD"),
          booking,
          serviceIds: target,
          clientIds: [clientId],
          payments: [
            {
              amount: 20,
              payment_currency: "USD",
              payment_method_id: 999000001,
              client_id: clientId,
              credit_account_id: entry.account_id,
              client_credit_mode: "DEBIT",
            },
          ],
        });
        expect({ debt: before.debt.USD, charge: payWithCredit.status }).toEqual(
          {
            debt: 20,
            charge: 201,
          },
        );
        expect((await list(id)).debt.USD).toBe(0);
        const debit = await db.creditEntry.findFirstOrThrow({
          where: {
            id_agency: agencyId,
            account_id: entry.account_id,
            receipt_id: (
              payWithCredit.body as { receipt: { id_receipt: number } }
            ).receipt.id_receipt,
            doc_type: "adjust_down",
          },
        });
        expect(Number(debit.amount)).toBe(20);
      },
    );

    it("respeta el pendiente de otro servicio cuando el excedente se transfiere a cuenta corriente", async () => {
      const { id, booking, ids } = await seed(872, [
        ["ARS", 100],
        ["ARS", 200],
      ]);
      await create({ ...payment(150), booking, serviceIds: ids });
      const r = await create({
        ...payment(150),
        booking,
        serviceIds: [ids[1]],
        clientIds: [clientId],
        allow_client_credit_excess: true,
        client_credit_client_id: clientId,
      });
      const entry = await db.creditEntry.findFirstOrThrow({
        where: {
          id_agency: agencyId,
          receipt_id: r.id_receipt,
          doc_type: "receipt",
        },
      });
      expect(Number(entry.amount)).toBe(50);
      expect((await list(id)).debt.ARS).toBe(50);
    });

    it("si el pasajero aplica su crédito a una segunda reserva, la ampliación de la primera sigue pendiente", async () => {
      const first = await seed(873, [["USD", 100]]);
      const second = await seed(874, [["USD", 20]]);
      const r = await create({
        ...payment(120, "USD"),
        booking: first.booking,
        serviceIds: first.ids,
        clientIds: [clientId],
        allow_client_credit_excess: true,
        client_credit_client_id: clientId,
      });
      const entry = await db.creditEntry.findFirstOrThrow({
        where: {
          id_agency: agencyId,
          receipt_id: r.id_receipt,
          doc_type: "receipt",
        },
      });
      expect(Number(entry.amount)).toBe(20);
      await db.service.update({
        where: { id_service: first.ids[0] },
        data: { sale_price: 120 },
      });
      const debit = await create({
        ...payment(20, "USD"),
        booking: second.booking,
        serviceIds: second.ids,
        clientIds: [clientId],
        payments: [
          {
            amount: 20,
            payment_currency: "USD",
            payment_method_id: 999000001,
            client_id: clientId,
            credit_account_id: entry.account_id,
            client_credit_mode: "DEBIT",
          },
        ],
      });
      const movement = await db.creditEntry.findFirstOrThrow({
        where: {
          id_agency: agencyId,
          account_id: entry.account_id,
          receipt_id: debit.id_receipt,
          doc_type: "adjust_down",
        },
      });
      expect(Number(movement.amount)).toBe(20);
      const one = await list(first.id);
      const two = await list(second.id);
      expect([one.debt.USD, two.debt.USD]).toEqual([20, 0]);
    });
  });
});
