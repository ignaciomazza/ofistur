import { randomUUID } from "node:crypto";
import { PrismaClient, type Prisma } from "@prisma/client";
import { SignJWT } from "jose";
import type { NextApiHandler, NextApiRequest, NextApiResponse } from "next";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const databaseUrl = process.env.OFISTUR_COMMISSION_INTEGRATION_DATABASE_URL;
const secret = "ofistur-commissions-integration-only";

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

describe.skipIf(!databaseUrl)("commissions on local PostgreSQL", () => {
  let db: PrismaClient;
  const agencyIds: number[] = [];
  let agencyId: number;
  let sellerId: number;
  let leaderId: number;
  let foreignUserId: number;
  let managerToken: string;
  let sellerToken: string;
  let leaderToken: string;
  let foreignToken: string;
  let teamId: number;
  let clientId: number;
  let operatorId: number;
  let commissions: NextApiHandler;
  let commissionById: NextApiHandler;
  let earnings: NextApiHandler;
  let my: NextApiHandler;
  let monthly: NextApiHandler;
  let byBooking: NextApiHandler;

  async function createAgency() {
    const agency = await db.agency.create({
      data: {
        name: "Comisiones local",
        legal_name: "Comisiones local",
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
      url.pathname !== "/ofistur_commission_local"
    ) {
      throw new Error(
        "Use the dedicated local database ofistur_commission_local",
      );
    }
    vi.stubEnv("JWT_SECRET", secret);
    db = new PrismaClient({ datasources: { db: { url: url.href } } });
    vi.doMock("@/lib/prisma", () => ({ default: db }));
    commissions = (await import("@/pages/api/commissions")).default;
    commissionById = (await import("@/pages/api/commissions/[id]")).default;
    earnings = (await import("@/pages/api/earnings")).default;
    my = (await import("@/pages/api/earnings/my")).default;
    monthly = (await import("@/pages/api/earnings/my-monthly")).default;
    byBooking = (await import("@/pages/api/earnings/by-booking")).default;

    agencyId = await createAgency();
    managerToken = (await createUser(agencyId, 1, "gerente")).token;
    const seller = await createUser(agencyId, 2, "vendedor");
    sellerId = seller.id;
    sellerToken = seller.token;
    const leader = await createUser(agencyId, 3, "lider");
    leaderId = leader.id;
    leaderToken = leader.token;
    const foreign = await createUser(await createAgency(), 1, "gerente");
    foreignUserId = foreign.id;
    foreignToken = foreign.token;

    const team = await db.salesTeam.create({
      data: {
        name: "Equipo local",
        id_agency: agencyId,
        agency_sales_team_id: 1,
        user_teams: { create: [{ id_user: sellerId }, { id_user: leaderId }] },
      },
    });
    teamId = team.id_team;
    const client = await db.client.create({
      data: {
        id_agency: agencyId,
        id_user: sellerId,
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
    await db.financeCurrency.createMany({
      data: ["USD", "ARS", "EUR"].map((code, index) => ({
        id_agency: agencyId,
        agency_finance_currency_id: index + 1,
        code,
        name: code,
        enabled: code !== "EUR",
      })),
    });

    for (const [valid_from, basis] of [
      ["2025-01-01", undefined],
      ["2025-02-01", "SALE"],
      ["2025-03-01", "SALE"],
      ["2025-03-01", "COST"],
    ] as const) {
      expect(
        await call(commissions, managerToken, {}, "POST", {
          owner_user_id: sellerId,
          own_pct: 10,
          valid_from,
          basis,
        }),
      ).toMatchObject({ status: 201, body: { basis: basis ?? "PROFIT" } });
    }
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.receipt.deleteMany({ where: { id_agency: { in: agencyIds } } });
      await db.booking.deleteMany({ where: { id_agency: { in: agencyIds } } });
      await db.travelGroup.deleteMany({
        where: { id_agency: { in: agencyIds } },
      });
      await db.salesTeam.deleteMany({
        where: { id_agency: { in: agencyIds } },
      });
      await db.agency.deleteMany({ where: { id_agency: { in: agencyIds } } });
    } finally {
      await db.$disconnect();
      vi.unstubAllEnvs();
    }
  });

  const standardService = {
    sale_price: 1000,
    cost_price: 800,
    totalCommissionWithoutVAT: 200,
    currency: "USD",
  };
  type TestService = Partial<Prisma.ServiceUncheckedCreateInput> & {
    paid?: number;
  };

  async function createBooking(
    day: string,
    options: {
      booking?: Partial<Prisma.BookingUncheckedCreateInput>;
      services?: TestService[];
    } = {},
  ) {
    const departure = new Date("2025-09-01T10:00:00Z");
    const booking = await db.booking.create({
      data: {
        id_agency: agencyId,
        id_user: sellerId,
        titular_id: clientId,
        pax_count: 1,
        status: "Abierta",
        clientStatus: "Pendiente",
        operatorStatus: "Pendiente",
        details: "Comisiones local",
        invoice_type: "",
        creation_date: new Date(`${day}T03:00:00Z`),
        departure_date: departure,
        return_date: departure,
        ...options.booking,
      },
    });
    const services: TestService[] = options.services ?? [standardService];
    for (const { paid = 600, ...service } of services) {
      const saved = await db.service.create({
        data: {
          ...standardService,
          type: "Hotel",
          description: "Hotel local",
          destination: "",
          reference: "",
          id_agency: agencyId,
          id_operator: operatorId,
          booking_id: booking.id_booking,
          departure_date: departure,
          return_date: departure,
          ...service,
        },
      });
      if (paid)
        await db.receipt.create({
          data: {
            id_agency: agencyId,
            bookingId_booking: booking.id_booking,
            receipt_number: randomUUID(),
            currency: saved.currency,
            amount_currency: saved.currency,
            amount: paid,
            amount_string: String(paid),
            concept: "Local",
            serviceIds: [saved.id_service],
            verification_status: "VERIFIED",
          },
        });
    }
    return booking.id_booking;
  }

  it.each([
    ["2025-01", "PROFIT", 200, 20, 180],
    ["2025-02", "SALE", 1000, 100, 100],
    ["2025-03", "COST", 800, 80, 120],
  ] as const)(
    "matches liquidation and personal earnings in %s (%s)",
    async (month, basis, base, seller, agency) => {
      for (const [day, bookingTotal] of [
        [`${month}-01`, false],
        [`${month}-10`, true],
      ] as const) {
        const id = await createBooking(day, {
          booking: bookingTotal
            ? {
                use_booking_sale_total_override: true,
                sale_totals: { USD: 1000 },
              }
            : {},
          services: [
            bookingTotal
              ? { ...standardService, sale_price: 900 }
              : standardService,
          ],
        });
        const query = { from: day, to: day, teamId: String(teamId) };
        expect(
          await call(byBooking, sellerToken, { bookingId: String(id) }),
        ).toMatchObject({
          status: 200,
          body: {
            rule: { basis, sellerPct: 10 },
            commissionBaseByCurrency: { USD: base },
            sellerEarningsByCurrency: { USD: seller },
          },
        });
        expect(await call(my, sellerToken, query)).toMatchObject({
          status: 200,
          body: { totals: { seller: { USD: seller } } },
        });
        expect(await call(monthly, sellerToken, query)).toMatchObject({
          status: 200,
          body: { items: [{ month, currency: "USD", seller, total: seller }] },
        });
        expect(await call(earnings, managerToken, query)).toMatchObject({
          status: 200,
          body: {
            totals: {
              sellerComm: { USD: seller },
              agencyShare: { USD: agency },
            },
            items: [
              { teamId, totalSellerComm: seller, totalAgencyShare: agency },
            ],
            statsByCurrency: { USD: { commissionTotal: 200 } },
            breakdowns: { byCountry: { "Sin pais": { USD: 200 } } },
            bookingDetails: [
              {
                bookingId: id,
                services: [
                  { sellerCommission: seller, agencyCommission: agency },
                ],
              },
            ],
          },
        });
      }
    },
  );

  it("keeps the historical fallback and resolves versions by creation when filtering by departure", async () => {
    const day = "2024-12-20";
    const id = await createBooking(day, {
      booking: { departure_date: new Date("2025-08-13T13:00:00Z") },
    });
    expect(
      await call(byBooking, sellerToken, { bookingId: String(id) }),
    ).toMatchObject({
      status: 200,
      body: {
        rule: { basis: "PROFIT", sellerPct: 100 },
        sellerEarningsByCurrency: { USD: 200 },
      },
    });
    const query = {
      from: "2025-08-13",
      to: "2025-08-13",
      dateField: "departure",
    };
    expect(await call(monthly, sellerToken, query)).toMatchObject({
      status: 200,
      body: { items: [{ month: "2025-08", seller: 200 }] },
    });
    expect(await call(earnings, managerToken, query)).toMatchObject({
      status: 200,
      body: { totals: { sellerComm: { USD: 200 }, agencyShare: { USD: 0 } } },
    });
  });

  it("validates version writes and keeps agency and role boundaries", async () => {
    const history = await call(commissions, managerToken, {
      userId: String(sellerId),
    });
    expect(history).toMatchObject({
      status: 200,
      body: [
        { basis: "COST" },
        { basis: "SALE" },
        { basis: "SALE" },
        { basis: "PROFIT" },
      ],
    });
    const [version] = history.body as { id_rule_set: number }[];
    const query = { id: String(version.id_rule_set) };
    expect(
      (
        await call(commissions, managerToken, {}, "POST", {
          owner_user_id: sellerId,
          basis: "MARGIN",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(commissions, managerToken, {}, "POST", {
          owner_user_id: foreignUserId,
          basis: "COST",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(commissions, sellerToken, {}, "POST", {
          owner_user_id: sellerId,
          basis: "COST",
        })
      ).status,
    ).toBe(403);
    expect(
      (await call(commissionById, sellerToken, query, "PUT", { basis: "SALE" }))
        .status,
    ).toBe(403);
    expect(
      (
        await call(commissionById, foreignToken, query, "PUT", {
          basis: "SALE",
        })
      ).status,
    ).toBe(403);
    expect(
      await call(commissions, foreignToken, { userId: String(sellerId) }),
    ).toEqual({ status: 200, body: [] });
    expect(
      (await call(commissionById, managerToken, query, "PUT", { basis: null }))
        .status,
    ).toBe(400);
    expect(
      (
        await call(commissionById, managerToken, query, "PUT", {
          shares: [{ beneficiary_user_id: foreignUserId, percent: 5 }],
        })
      ).status,
    ).toBe(400);
    expect(
      await call(commissionById, managerToken, query, "PUT", { own_pct: 10 }),
    ).toMatchObject({ status: 200, body: { basis: "COST" } });
    expect(
      await call(commissionById, managerToken, query, "PUT", { basis: "SALE" }),
    ).toMatchObject({
      status: 200,
      body: { basis: "SALE", valid_from: "2025-03-01T03:00:00.000Z" },
    });
  });

  it("applies overrides and fee precedence in service mode and excludes linked group sales", async () => {
    expect(
      (
        await call(commissions, managerToken, {}, "POST", {
          owner_user_id: sellerId,
          valid_from: "2025-04-01",
          basis: "COST",
          own_pct: 10,
          shares: [{ beneficiary_user_id: leaderId, percent: 5 }],
        })
      ).status,
    ).toBe(201);
    const day = "2025-04-10";
    const id = await createBooking(day, {
      services: [
        {
          ...standardService,
          totalCommissionWithoutVAT: 230,
          transfer_fee_amount: 10,
          transfer_fee_pct: 0.04,
          extra_costs_amount: 15,
          extra_taxes_amount: 5,
        },
      ],
    });
    const [service] = await db.service.findMany({ where: { booking_id: id } });
    await db.booking.update({
      where: { id_booking: id },
      data: {
        commission_overrides: {
          booking: { sellerPct: 30, leaders: { [leaderId]: 7 } },
          currency: {
            USD: {
              sellerPct: 20,
              leaders: { [leaderId]: 4, [foreignUserId]: 9 },
            },
          },
          service: { [service.id_service]: { sellerPct: 25 } },
        },
      },
    });
    const group = await db.travelGroup.create({
      data: {
        id_agency: agencyId,
        id_user: sellerId,
        name: "Grupo local",
        type: "GRUPAL",
      },
    });
    const groupId = await createBooking(day, {
      booking: { travel_group_id: group.id_travel_group },
    });
    const query = { from: day, to: day };
    expect(
      await call(byBooking, sellerToken, { bookingId: String(id) }),
    ).toMatchObject({
      status: 200,
      body: {
        commissionBaseByCurrency: { USD: 800 },
        sellerEarningsByCurrency: { USD: 200 },
      },
    });
    expect(
      (await call(byBooking, foreignToken, { bookingId: String(id) })).status,
    ).toBe(404);
    expect(
      (await call(byBooking, sellerToken, { bookingId: String(groupId) }))
        .status,
    ).toBe(404);
    expect((await call(earnings, sellerToken, query)).status).toBe(403);
    expect(await call(earnings, managerToken, query)).toMatchObject({
      status: 200,
      body: {
        totals: {
          sellerComm: { USD: 200 },
          leaderComm: { USD: 32 },
          agencyShare: { USD: -32 },
        },
        bookingDetails: [
          {
            bookingId: id,
            services: [
              {
                sellerCommission: 200,
                leaderCommission: 32,
                agencyCommission: -32,
              },
            ],
          },
        ],
      },
    });
    expect(await call(my, sellerToken, query)).toMatchObject({
      status: 200,
      body: { totals: { seller: { USD: 200 } } },
    });
    expect(await call(my, leaderToken, query)).toMatchObject({
      status: 200,
      body: { totals: { beneficiary: { USD: 32 } } },
    });
    expect(await call(monthly, leaderToken, query)).toMatchObject({
      status: 200,
      body: { items: [{ beneficiary: 32, total: 32 }] },
    });
  });

  it("calculates booking totals per currency with adjustments and the collection threshold", async () => {
    const day = "2025-04-15";
    const id = await createBooking(day, {
      booking: {
        use_booking_sale_total_override: true,
        sale_totals: { USD: 1000, ARS: 100, EUR: 900 },
      },
      services: [
        {
          sale_price: 300,
          cost_price: 500,
          other_taxes: 10,
          paid: 400,
          extra_adjustments: [
            { source: "service", kind: "cost", valueType: "fixed", value: 12 },
          ],
          billing_override: {
            meta: { grossIncomeTaxEnabled: true, grossIncomeTaxAmount: 8 },
          },
        },
        { sale_price: 200, cost_price: 300, other_taxes: 5, paid: 200 },
        { currency: "ARS", sale_price: 100, cost_price: 120, paid: 30 },
        { currency: "EUR", sale_price: 900, cost_price: 400, paid: 900 },
      ],
    });
    const [service] = await db.service.findMany({
      where: { booking_id: id },
      orderBy: { id_service: "asc" },
    });
    await db.booking.update({
      where: { id_booking: id },
      data: {
        commission_overrides: {
          booking: { sellerPct: 20, leaders: { [leaderId]: 7 } },
          currency: { USD: { sellerPct: 15, leaders: { [leaderId]: 4 } } },
          service: { [service.id_service]: { sellerPct: 99 } },
        },
      },
    });
    expect(
      await call(byBooking, sellerToken, { bookingId: String(id) }),
    ).toMatchObject({
      status: 200,
      body: {
        commissionBaseByCurrency: { USD: 800, ARS: 120 },
        sellerEarningsByCurrency: { USD: 120, ARS: 24 },
      },
    });
    const query = { from: day, to: day };
    const totals = {
      sellerComm: { USD: 120 },
      leaderComm: { USD: 32 },
      agencyShare: { USD: 13 },
    };
    expect(await call(earnings, managerToken, query)).toMatchObject({
      status: 200,
      body: {
        totals,
        statsByCurrency: { USD: { commissionTotal: 165 } },
        bookingDetails: [
          {
            bookingId: id,
            services: [
              { sellerCommission: 72, agencyCommission: 7.8 },
              { sellerCommission: 48, agencyCommission: 5.2 },
            ],
          },
        ],
      },
    });
    const included = await call(earnings, managerToken, {
      ...query,
      minPaidPct: "25",
    });
    expect(included).toMatchObject({
      status: 200,
      body: {
        totals: {
          sellerComm: { USD: 120, ARS: 24 },
          leaderComm: { USD: 32, ARS: 8.4 },
          agencyShare: { USD: 13, ARS: -52.4 },
        },
      },
    });
    expect(await call(my, sellerToken, query)).toEqual({
      status: 200,
      body: {
        totals: {
          seller: { USD: 120 },
          beneficiary: {},
          grandTotal: { USD: 120 },
        },
      },
    });
    expect(await call(monthly, leaderToken, query)).toMatchObject({
      status: 200,
      body: { items: [{ currency: "USD", beneficiary: 32 }] },
    });
  });
});
