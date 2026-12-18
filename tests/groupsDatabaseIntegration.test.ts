import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PrismaClient, Prisma } from "@prisma/client";
import type { NextApiRequest, NextApiResponse } from "next";
import { SignJWT } from "jose";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Writable } from "node:stream";
import { inflateSync } from "node:zlib";
import QRCode from "qrcode";
import { todayDateKeyInBuenosAires } from "@/lib/buenosAiresDate";
import type { GroupOperatorDetailResponse } from "@/lib/groups/operatorDetailTypes";
import { VIRTUAL_OPERATOR_CREDIT_METHOD_ID } from "@/lib/groups/groupReceiptMetadata";
import { seedGroupOperatorDetail } from "./fixtures/groupOperatorDetailScenario.mjs";
import {
  fiscalTrace,
  interruptNextSubmission,
  loseNextAuthorization,
  mismatchNextAssociation,
  resetFiscalSimulator,
} from "./fixtures/groupFiscalSimulator.mjs";

const url = process.env.OFISTUR_GROUPS_INTEGRATION_DATABASE_URL;
type ApiHandler = (req: NextApiRequest, res: NextApiResponse) => Promise<unknown>;
const fiscal = vi.hoisted(() => ({
  voucher: vi.fn(),
  regime: vi.fn(),
}));
vi.mock("@/services/afip/afipConfig", () => import("./fixtures/groupFiscalSimulator.mjs"));
vi.mock("@/services/afip/createVoucherService", async (original) => ({
  ...await original<typeof import("@/services/afip/createVoucherService")>(),
  createVoucherService: fiscal.voucher,
}));
vi.mock("@/services/arca/regimeMonitor", () => ({
  refreshIssuerRegime: fiscal.regime,
}));

function response() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status: vi.fn(),
    json: vi.fn(),
    setHeader: vi.fn(),
    end: vi.fn(),
  };
  res.status.mockImplementation((status: number) => {
    res.statusCode = status;
    return res;
  });
  res.json.mockImplementation((body: unknown) => {
    res.body = body;
    return res;
  });
  return { res, http: res as unknown as NextApiResponse };
}

// Compare what the PDF renders. The renderer assigns its own document metadata on each download.
function pdfPageDigests(bytes: Buffer) {
  const contents = bytes.toString("latin1");
  const pages = [...contents.matchAll(/\/Type \/Page\b[^]*?\/Contents (\d+) 0 R/g)];
  expect(pages.length).toBeGreaterThan(0);
  return pages.map(([, reference]) => {
    const objectAt = contents.indexOf(`\n${reference} 0 obj\n`);
    const streamAt = contents.indexOf("\nstream\n", objectAt);
    const length = Number(contents.slice(objectAt, streamAt).match(/\/Length (\d+)/)?.[1]);
    expect(objectAt).toBeGreaterThanOrEqual(0);
    expect(streamAt).toBeGreaterThan(objectAt);
    expect(length).toBeGreaterThan(0);
    const bodyAt = streamAt + "\nstream\n".length;
    const body = bytes.subarray(bodyAt, bodyAt + length);
    return createHash("sha256").update(inflateSync(body)).digest("hex");
  });
}

describe.runIf(!!url)(
  "group integration against dedicated local PostgreSQL (no real ARCA)",
  () => {
    let db: PrismaClient;
    let groupReceipts: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let groupReceipt: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let groupInvoices: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let groupNotes: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let paymentPlans: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let clientsPanel: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let globalPlans: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let calendar: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let financialReport: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let passengerApi: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let invoicePdf: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let notePdf: (
      req: NextApiRequest,
      res: NextApiResponse,
    ) => Promise<unknown>;
    let qr: string;
    let agencyId: number;
    let userId: number;
    let clientId: number;
    let groupId: number;
    let passengerId: number;
    let inventoryId: number;
    let token: string;
    const secret = "ofistur-groups-integration-only-secret";
    let voucherNumber = 99000000;

    beforeAll(async () => {
      const parsed = new URL(url!);
      if (
        parsed.protocol !== "postgresql:" ||
        parsed.hostname !== "127.0.0.1" ||
        parsed.port !== "5432" ||
        parsed.pathname !== "/ofistur_groups_local"
      )
        throw new Error(
          "Integration tests refuse any database except the dedicated local one",
        );
      process.env.JWT_SECRET = secret;
      db = new PrismaClient({ datasources: { db: { url: url! } } });
      const [localDatabase] = await db.$queryRaw<{ owner_marker: string | null }[]>`
        SELECT shobj_description(oid, 'pg_database') AS owner_marker
        FROM pg_database WHERE datname = current_database()
      `;
      if (localDatabase?.owner_marker !== "ofistur:groups:local-only:v1") {
        throw new Error(
          "Integration tests require the dedicated database's ownership marker",
        );
      }
      vi.doMock("@/lib/prisma", () => ({ default: db, Prisma }));
      groupReceipts = (await import("@/pages/api/groups/[id]/finance/receipts"))
        .default;
      groupReceipt = (
        await import("@/pages/api/groups/[id]/finance/receipts/[receiptId]")
      ).default;
      groupInvoices = (await import("@/pages/api/groups/[id]/finance/invoices"))
        .default;
      groupNotes = (
        await import("@/pages/api/groups/[id]/finance/credit-notes")
      ).default;
      paymentPlans = (
        await import("@/pages/api/groups/[id]/bulk/payment-plans")
      ).default;
      clientsPanel = (await import("@/pages/api/clients/panel")).default;
      globalPlans = (await import("@/pages/api/client-payments")).default;
      calendar = (await import("@/pages/api/calendar")).default;
      financialReport = (await import("@/pages/api/groups/finance-report"))
        .default;
      passengerApi = (
        await import("@/pages/api/groups/[id]/passengers/[passengerId]")
      ).default;
      invoicePdf = (await import("@/pages/api/invoices/[id]/pdf")).default;
      notePdf = (await import("@/pages/api/credit-notes/[id]/pdf")).default;
      qr = await QRCode.toDataURL("PRUEBA LOCAL - SIN VALIDEZ FISCAL");
    });

    beforeEach(async () => {
      vi.clearAllMocks();
      resetFiscalSimulator();
      fiscal.regime.mockResolvedValue(undefined);
      const marker = randomUUID();
      const agency = await db.agency.create({
        data: {
          name: `TEST GROUPS ${marker.slice(0, 8)}`,
          legal_name: "TEST LOCAL ONLY",
          tax_id: `LOCAL-${marker.slice(0, 8)}`,
          email: `${marker}@example.invalid`,
        },
      });
      agencyId = agency.id_agency;
      const user = await db.user.create({
        data: {
          id_agency: agencyId,
          agency_user_id: 1,
          first_name: "Test",
          last_name: "Local",
          email: `manager-${marker}@example.invalid`,
          password: "NOT-A-LOGIN-CREDENTIAL",
          role: "gerente",
        },
      });
      userId = user.id_user;
      const client = await db.client.create({
        data: {
          id_agency: agencyId,
          id_user: userId,
          agency_client_id: 1,
          first_name: "Pasajero",
          last_name: "PRUEBA LOCAL",
          phone: "",
          dni_number: "99000123",
          nationality: "Argentina",
          gender: "X",
        },
      });
      clientId = client.id_client;
      await db.agencyBillingConfig.create({
        data: {
          id_agency: agencyId,
          agency_billing_config_id: 1,
          plan_key: "medio",
          billing_users: 3,
          currency: "USD",
          start_date: new Date(),
        },
      });
      const group = await db.travelGroup.create({
        data: {
          id_agency: agencyId,
          id_user: userId,
          agency_travel_group_id: 1,
          name: "Grupal PRUEBA LOCAL",
          type: "AGENCIA",
          start_date: new Date("2026-12-01T12:00:00Z"),
          end_date: new Date("2026-12-10T12:00:00Z"),
        },
      });
      groupId = group.id_travel_group;
      const passenger = await db.travelGroupPassenger.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_passenger_id: 1,
          travel_group_id: groupId,
          client_id: clientId,
        },
      });
      passengerId = passenger.id_travel_group_passenger;
      const inventory = await db.travelGroupInventory.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_inventory_id: 1,
          travel_group_id: groupId,
          inventory_type: "CUPO",
          label: "Servicio PRUEBA",
          total_qty: 10,
          currency: "USD",
          unit_cost: 50,
        },
      });
      inventoryId = inventory.id_travel_group_inventory;
      await db.travelGroupClientPayment.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_client_payment_id: 1,
          travel_group_id: groupId,
          travel_group_passenger_id: passengerId,
          client_id: clientId,
          service_ref: String(900000000 + inventoryId),
          concept: "Asignación: Servicio PRUEBA",
          amount: 121,
          currency: "USD",
          due_date: new Date(),
          metadata: { record_type: "SERVICE_ASSIGNMENT" },
        },
      });
      await db.agencyCounter.create({
        data: {
          id_agency: agencyId,
          key: "travel_group_client_payment",
          next_value: 2,
        },
      });
      token = await new SignJWT({
        id_user: userId,
        id_agency: agencyId,
        role: "gerente",
      })
        .setProtectedHeader({ alg: "HS256" })
        .setExpirationTime("5m")
        .sign(new TextEncoder().encode(secret));
      fiscal.voucher.mockImplementation(
        async (
          _req,
          _type,
          doc,
          docType,
          _services,
          currency,
          _rate,
          _date,
          _manual,
          lifecycle,
        ) => {
          const payload = {
            PtoVta: 1,
            CbteTipo: 6,
            CbteDesde: ++voucherNumber,
            CbteHasta: voucherNumber,
            CbteFch: Number(todayDateKeyInBuenosAires().replaceAll("-", "")),
            DocTipo: docType,
            DocNro: Number(doc),
            ImpTotal: 121,
            ImpNeto: 100,
            ImpIVA: 21,
            ImpTotConc: 0,
            ImpOpEx: 0,
            MonId: currency,
            MonCotiz: 1,
            Iva: [{ Id: 5, BaseImp: 100, Importe: 21 }],
          };
          await lifecycle?.onPrepared?.(payload);
          await lifecycle?.onSubmitting?.();
          const details = {
            ...payload,
            CAE: "99990000001234",
            CAEFchVto: "20990101",
          };
          await lifecycle?.onAuthorized?.(details);
          return { success: true, details, qrBase64: qr };
        },
      );
    });

    afterEach(async () => {
      if (!agencyId) return;
      await db.$transaction(async (tx) => {
        const own = await tx.agency.findUnique({
          where: { id_agency: agencyId },
        });
        if (
          !own?.name.startsWith("TEST GROUPS ") ||
          own.legal_name !== "TEST LOCAL ONLY"
        )
          throw new Error("Fixture cleanup refused a non-test agency");
        await tx.creditNote.deleteMany({ where: { id_agency: agencyId } });
        await tx.invoice.deleteMany({ where: { id_agency: agencyId } });
        await tx.invoiceIssuanceAttempt.deleteMany({
          where: { id_agency: agencyId },
        });
        await tx.travelGroupInvoice.deleteMany({
          where: { id_agency: agencyId },
        });
        await tx.creditEntry.deleteMany({ where: { id_agency: agencyId } });
        await tx.investment.deleteMany({ where: { id_agency: agencyId } });
        await tx.receipt.deleteMany({ where: { id_agency: agencyId } });
        await tx.travelGroupReceipt.deleteMany({
          where: { id_agency: agencyId },
        });
        await tx.travelGroupOperatorPayment.deleteMany({
          where: { id_agency: agencyId },
        });
        await tx.travelGroupOperatorDue.deleteMany({
          where: { id_agency: agencyId },
        });
        await tx.travelGroupClientPayment.deleteMany({
          where: { id_agency: agencyId },
        });
        await tx.travelGroup.deleteMany({ where: { id_agency: agencyId } });
        await tx.service.deleteMany({ where: { id_agency: agencyId } });
        await tx.booking.deleteMany({ where: { id_agency: agencyId } });
        await tx.agency.delete({ where: { id_agency: agencyId } });
      });
      expect(await db.agency.count({ where: { id_agency: agencyId } })).toBe(0);
      agencyId = 0;
    });
    afterAll(async () => {
      await db?.$disconnect();
    });

    function request(
      method: string,
      body: Record<string, unknown> = {},
    ): NextApiRequest {
      return {
        method,
        body,
        query: { id: String(groupId) },
        cookies: { token },
        headers: {},
      } as unknown as NextApiRequest;
    }
    async function receiptFixture() {
      const operators = await Promise.all(
        [1, 2].map((id) =>
          db.operator.create({
            data: {
              id_agency: agencyId,
              agency_operator_id: id,
              name: "Mismo nombre de prueba",
            },
          }),
        ),
      );
      await db.travelGroupInventory.update({
        where: { id_travel_group_inventory: inventoryId },
        data: {
          note: `[OFI_INV_META]${JSON.stringify({ operatorId: operators[0].id_operator })}[/OFI_INV_META]`,
        },
      });
      const second = await db.travelGroupInventory.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_inventory_id: 2,
          travel_group_id: groupId,
          inventory_type: "CUPO",
          label: "Traslado PRUEBA",
          total_qty: 10,
          currency: "USD",
          unit_cost: 30,
          note: `[OFI_INV_META]${JSON.stringify({ operatorId: operators[1].id_operator })}[/OFI_INV_META]`,
        },
      });
      const refs = [
        900000000 + inventoryId,
        900000000 + second.id_travel_group_inventory,
      ];
      await db.travelGroupClientPayment.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_client_payment_id: 2,
          travel_group_id: groupId,
          travel_group_passenger_id: passengerId,
          client_id: clientId,
          service_ref: String(refs[1]),
          concept: "Asignación: Traslado PRUEBA",
          amount: 100,
          currency: "USD",
          due_date: new Date(),
          metadata: { record_type: "SERVICE_ASSIGNMENT" },
        },
      });
      return { operators, refs };
    }
    function receiptBody(refs: number[], extra: Record<string, unknown> = {}) {
      return {
        passengerId,
        clientIds: [clientId],
        serviceIds: refs,
        amount: 100,
        amountCurrency: "USD",
        amountString: "CIEN",
        concept: "PRUEBA LOCAL",
        payments: [{ amount: 100, payment_currency: "USD", fee_amount: 0 }],
        ...extra,
      };
    }
    async function operatorCreditFixture() {
      const { operators, refs } = await receiptFixture();
      const [operator, another] = operators;
      async function account(accountNumber: number, currency: string, operatorId = operator.id_operator, enabled = true) {
        return db.creditAccount.create({ data: {
          id_agency: agencyId,
          agency_credit_account_id: accountNumber,
          operator_id: operatorId,
          currency,
          balance: 70,
          enabled,
        } });
      }
      const usd = await account(1, "USD");
      const ars = await account(2, "ARS");
      const disabled = await account(3, "USD", operator.id_operator, false);
      const operatorCreditMethod = await db.financePaymentMethod.create({ data: {
        id_agency: agencyId, agency_finance_payment_method_id: 1,
        name: "Crédito operador", code: "operator_credit",
      } });
      const pay = (amount: number, creditAccount = usd) => ({
        amount,
        payment_currency: creditAccount.currency,
        payment_method_id: VIRTUAL_OPERATOR_CREDIT_METHOD_ID,
        operator_id: operator.id_operator,
        credit_account_id: creditAccount.id_credit_account,
      });
      async function balance(creditAccount = usd) {
        const row = await db.creditAccount.findUniqueOrThrow({ where: { id_credit_account: creditAccount.id_credit_account } });
        return row.balance.toNumber();
      }
      const body = (extra: Record<string, unknown> = {}) => receiptBody(refs, {
        request_key: randomUUID(),
        issue_date: "2026-11-20",
        payments: [pay(100)],
        ...extra,
      });
      return { usd, ars, disabled, another, operator, operatorCreditMethod, pay, body, balance };
    }

    async function callReceipt(method: string, body: Record<string, unknown>, receiptId?: number) {
      const req = request(method, body);
      if (receiptId) req.query.receiptId = String(receiptId);
      const out = response();
      await (receiptId ? groupReceipt : groupReceipts)(req, out.http);
      return out.res;
    }

    async function createTestInstallment(
      number: number,
      amount: number,
      passenger = { id: passengerId, client: clientId },
    ) {
      return db.travelGroupClientPayment.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_client_payment_id: number,
          travel_group_id: groupId,
          travel_group_passenger_id: passenger.id,
          client_id: passenger.client,
          service_ref: String(900000000 + inventoryId),
          concept: `Cuota ficticia ${number}`,
          amount,
          currency: "USD",
          due_date: new Date(Date.UTC(2026, 11, number, 12)),
          metadata: { record_type: "PAYMENT_INSTALLMENT" },
        },
      });
    }

    async function cashFixture() {
      const method = await db.financePaymentMethod.create({
        data: {
          id_agency: agencyId,
          agency_finance_payment_method_id: 1,
          name: "Efectivo de prueba",
          code: "cash",
        },
      });
      const account = await db.financeAccount.create({
        data: {
          id_agency: agencyId,
          agency_finance_account_id: 1,
          name: "Caja de prueba",
          currency: "USD",
        },
      });
      return { method, account };
    }

    async function anotherTestGroup() {
      return db.travelGroup.create({
        data: {
          id_agency: agencyId,
          id_user: userId,
          agency_travel_group_id: 90,
          name: "Grupal separada de prueba",
          type: "AGENCIA",
          start_date: new Date("2026-12-01T12:00:00Z"),
          end_date: new Date("2026-12-10T12:00:00Z"),
        },
      });
    }

    it.each(["individual", "lote"])(
      "no informa cobros de cuenta corriente de cliente sin descontarlos (%s)",
      async (scope) => {
        const { method } = await cashFixture();
        await db.financePaymentMethod.update({
          where: { id_method: method.id_method },
          data: { name: "Crédito/corriente cliente" },
        });
        const installment = await createTestInstallment(2, 100);
        const where = { id_agency: agencyId };
        if (scope === "lote") {
          const bulk = (await import("@/pages/api/groups/[id]/bulk/collect"))
            .default;
          const out = response();
          await bulk(
            request("POST", {
              request_key: randomUUID(),
              issue_date: todayDateKeyInBuenosAires(),
              paymentIds: [installment.id_travel_group_client_payment],
              payment_method_id: method.id_method,
            }),
            out.http,
          );
          expect(out.res.body).toMatchObject({
            code: "GROUP_RECEIPT_CLIENT_CREDIT_UNSUPPORTED",
          });
          expect(out.res.statusCode).toBe(400);
        } else {
          const attempt = await callReceipt(
            "POST",
            receiptBody([900000000 + inventoryId], {
              payments: [
                {
                  amount: 100,
                  payment_currency: "USD",
                  payment_method_id: method.id_method,
                },
              ],
            }),
          );
          expect(attempt.statusCode).toBe(400);
        }
        expect(await db.travelGroupReceipt.count({ where })).toBe(0);
        expect(await db.creditEntry.count({ where })).toBe(0);
        expect(
          await db.travelGroupClientPayment.count({
            where: { ...where, status: "PAGADA" },
          }),
        ).toBe(0);
      },
    );

    it("impide el excedente en grupales, permite ampliar la venta y cobrar sólo la diferencia", async () => {
      const update = (
        await import("@/pages/api/groups/[id]/passengers/single-update")
      ).default;
      const setSale = async (usd: number) => {
        const out = response();
        await update(
          request("POST", {
            passengerIds: [passengerId],
            metadata: {
              use_sale_total_override: true,
              sale_totals: { USD: usd },
            },
          }),
          out.http,
        );
        expect(out.res.statusCode).toBe(200);
      };
      const pay = (amount: number) =>
        callReceipt(
          "POST",
          receiptBody([], {
            amount,
            allow_client_credit_excess: true,
            client_credit_client_id: clientId,
            payments: [{ amount, payment_currency: "USD" }],
          }),
        );
      await setSale(100);
      expect((await pay(120)).statusCode).toBe(400);
      expect((await pay(100)).statusCode).toBe(201);
      await setSale(120);
      expect((await pay(21)).statusCode).toBe(400);
      expect((await pay(20)).statusCode).toBe(201);
      expect((await pay(1)).statusCode).toBe(400);
      expect(
        await db.creditEntry.count({ where: { id_agency: agencyId } }),
      ).toBe(0);
    });

    it("valida la moneda acreditada incluso cuando el pasajero aún debe en otra moneda", async () => {
      const { refs } = await receiptFixture();
      await db.travelGroupInventory.update({
        where: { id_travel_group_inventory: refs[1] - 900000000 },
        data: { currency: "ARS" },
      });
      await db.travelGroupClientPayment.updateMany({
        where: { id_agency: agencyId, service_ref: String(refs[1]) },
        data: { currency: "ARS", amount: 163080 },
      });
      const pay = (ids: number[], amount: number, cc: string) =>
        callReceipt(
          "POST",
          receiptBody(ids, {
            amount,
            amountCurrency: cc,
            payments: [{ amount, payment_currency: cc }],
          }),
        );
      expect((await pay(refs, 121, "USD")).statusCode).toBe(400);
      expect((await pay([refs[0]], 121, "USD")).statusCode).toBe(201);
      expect((await pay([refs[0]], 80, "ARS")).statusCode).toBe(400);
      expect((await pay([refs[1]], 163080, "ARS")).statusCode).toBe(201);
    });

    it("mantiene el precio pactado independiente de las imputaciones y descarta totales vacíos", async () => {
      const update = (
        await import("@/pages/api/groups/[id]/passengers/single-update")
      ).default;
      const setTotal = async (sale_totals: Record<string, number>) => {
        const out = response();
        await update(
          request("POST", {
            passengerIds: [passengerId],
            metadata: { use_sale_total_override: true, sale_totals },
          }),
          out.http,
        );
        return out.res.statusCode;
      };
      expect(await setTotal({})).toBe(400);
      expect(await setTotal({ USD: 200 })).toBe(200);
      const ref = 900000000 + inventoryId;
      const first = await callReceipt(
        "POST",
        receiptBody([ref], {
          serviceAllocations: [
            { service_id: ref, amount_service: 40, service_currency: "USD" },
          ],
        }),
      );
      expect(first.statusCode).toBe(201);
      expect((await callReceipt("POST", receiptBody([]))).statusCode).toBe(201);
      expect((await callReceipt("POST", receiptBody([ref]))).statusCode).toBe(
        400,
      );
    });

    it("el PDF individualiza la única imputación aunque estén seleccionados ambos servicios", async () => {
      const { refs } = await receiptFixture();
      const output = await callReceipt(
        "POST",
        receiptBody(refs, {
          serviceAllocations: [
            {
              service_id: refs[1],
              amount_service: 40,
              service_currency: "USD",
            },
          ],
        }),
      );
      expect(output.statusCode).toBe(201);
      const row = await db.travelGroupReceipt.findFirstOrThrow({
        where: { id_agency: agencyId },
      });
      expect(row.service_refs).toHaveLength(2);
      const pdf = (
        await import("@/pages/api/groups/[id]/finance/receipts/[receiptId]/pdf")
      ).default;
      const render = async () =>
        pdfPageDigests(
          await renderPdf(pdf, row.id_travel_group_receipt, undefined, {
            id: String(groupId),
            receiptId: String(row.id_travel_group_receipt),
          }),
        );
      vi.stubGlobal("React", (await import("react")).default);
      try {
        const original = await render();
        await db.travelGroupInventory.update({
          where: { id_travel_group_inventory: inventoryId },
          data: { label: "EXCLUIDO" },
        });
        expect(await render()).toEqual(original);
        await db.travelGroupInventory.update({
          where: { id_travel_group_inventory: refs[1] - 900000000 },
          data: { label: "INCLUIDO" },
        });
        expect(await render()).not.toEqual(original);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("recovers a cash receipt under contention and preserves a later same-amount collection and cancellation", async () => {
      const { method, account } = await cashFixture();
      await createTestInstallment(2, 20);
      await createTestInstallment(3, 20);
      const where = { id_agency: agencyId };
      const requestKey = randomUUID();
      const initial = receiptBody([900000000 + inventoryId], {
        request_key: requestKey,
        amount: 20,
        amountString: "VEINTE",
        issue_date: todayDateKeyInBuenosAires(),
        payments: [
          {
            amount: 20,
            payment_currency: "USD",
            payment_method_id: method.id_method,
            account_id: account.id_account,
          },
        ],
      });
      const post = (body: Record<string, unknown> = initial) =>
        callReceipt("POST", body);
      const concurrent = await Promise.all([post(), post()]);
      expect(
        concurrent.map((r) => r.statusCode).sort(),
        JSON.stringify(concurrent.map((r) => r.body)),
      ).toEqual([200, 201]);
      const [first] = concurrent;
      expect(concurrent[1].body).toEqual(first.body);
      expect((await post()).body).toEqual(first.body);
      const row = await db.travelGroupReceipt.findFirstOrThrow({ where });
      expect(row).toMatchObject({
        amount: new Prisma.Decimal(20),
        metadata: {
          payments: [
            expect.objectContaining({
              account_id: account.id_account,
              amount: 20,
            }),
          ],
        },
      });
      const { computeExpectedAccountBalanceAtDate } = await import(
        "@/lib/financeAccountBalance"
      );
      const cashBalance = () =>
        computeExpectedAccountBalanceAtDate(
          agencyId,
          account.id_account,
          "USD",
          new Date(Date.now() + 86_400_000),
        );
      expect((await cashBalance()).expected).toBe(20);
      expect(await db.travelGroupReceipt.count({ where })).toBe(1);
      expect(
        await db.travelGroupClientPayment.count({
          where: {
            ...where,
            status: "PAGADA",
            receipt_id: row.id_travel_group_receipt,
          },
        }),
      ).toBe(1);
      expect(
        (await post({ ...initial, concept: "Otra operación" })).statusCode,
      ).toBe(409);

      const other = await anotherTestGroup();
      const wrongGroup = request("GET");
      wrongGroup.query = {
        id: String(other.id_travel_group),
        request_key: requestKey,
      };
      const deniedLookup = response();
      await groupReceipts(wrongGroup, deniedLookup.http);
      expect(deniedLookup.res.statusCode).toBe(404);
      expect(deniedLookup.res.body).not.toHaveProperty("receipt");

      await db.user.update({
        where: { id_user: userId },
        data: { role: "vendedor" },
      });
      expect((await post()).statusCode).toBe(403);
      await db.user.update({
        where: { id_user: userId },
        data: { role: "gerente" },
      });

      const distinct = await post({ ...initial, request_key: randomUUID() });
      expect(distinct.statusCode, JSON.stringify(distinct.body)).toBe(201);
      expect(await db.travelGroupReceipt.count({ where })).toBe(2);
      expect(
        await db.travelGroupClientPayment.count({
          where: { ...where, status: "PAGADA" },
        }),
      ).toBe(2);
      expect(await db.creditEntry.count({ where })).toBe(0);
      expect((await cashBalance()).expected).toBe(40);
      expect(
        (await callReceipt("DELETE", {}, row.id_travel_group_receipt))
          .statusCode,
      ).toBe(204);
      expect((await post()).statusCode).toBe(409);
      expect(await db.travelGroupReceipt.count({ where })).toBe(1);
      expect(
        await db.travelGroupClientPayment.count({
          where: { ...where, status: "PAGADA" },
        }),
      ).toBe(1);
      expect((await cashBalance()).expected).toBe(20);
    });

    it("posts each currency once, survives simultaneous and later retries, and leaves colliding ordinary entries alone", async () => {
      const { usd, ars, pay, body, balance, operatorCreditMethod } = await operatorCreditFixture();
      const initial = body({
        base_amount: 100, base_currency: "USD",
        payments: [pay(20), { ...pay(30), payment_method_id: operatorCreditMethod.id_method }, pay(5000, ars)],
      });
      const [{ next_id: collidingReceiptId }] = await db.$queryRaw<Array<{ next_id: number }>>`
        SELECT (last_value + CASE WHEN is_called THEN 1 ELSE 0 END)::INTEGER AS next_id
        FROM "TravelGroupReceipt_id_travel_group_receipt_seq"
      `;
      const ordinary = await db.receipt.create({ data: {
        id_receipt: collidingReceiptId, id_agency: agencyId,
        receipt_number: `ORD-${randomUUID()}`, amount: 12,
        amount_currency: "USD", amount_string: "DOCE", currency: "USD",
        concept: "Recibo habitual del mismo ID", serviceIds: [], clientIds: [clientId],
      } });
      const booking = await db.booking.create({ data: {
        id_booking: passengerId, agency_booking_id: 1, id_agency: agencyId,
        id_user: userId, titular_id: clientId, details: "Reserva del mismo ID que el pasajero",
        clientStatus: "Pendiente", operatorStatus: "Pendiente", status: "ABIERTO",
        invoice_type: "B", pax_count: 1, departure_date: new Date("2026-12-01T12:00:00Z"),
        return_date: new Date("2026-12-10T12:00:00Z"),
      } });
      const historicEntry = await db.creditEntry.create({ data: {
        id_agency: agencyId, agency_credit_entry_id: 9000,
        account_id: usd.id_credit_account, amount: 12, currency: "USD",
        concept: "Movimiento histórico", doc_type: "receipt",
        receipt_id: ordinary.id_receipt, booking_id: booking.id_booking,
      } });
      const results = await Promise.all([callReceipt("POST", initial), callReceipt("POST", initial)]);
      expect(results.map((res) => res.statusCode).sort(), JSON.stringify(results.map((res) => res.body))).toEqual([200, 201]);
      const receipt = (results[0].body as { receipt: { id_receipt: number; receipt_number: string } }).receipt;
      const groupReceiptId = receipt.id_receipt;
      expect(groupReceiptId).toBe(ordinary.id_receipt);
      expect(results[1].body).toMatchObject({ receipt });
      const entries = () => db.creditEntry.findMany({ where: { travel_group_receipt_id: groupReceiptId }, orderBy: { account_id: "asc" } });
      const posted = await entries();
      expect(posted.map((entry) => [entry.currency, Number(entry.amount)])).toEqual([["USD", 50], ["ARS", 5000]]);
      expect(posted[0]).toMatchObject({ receipt_id: null, booking_id: null, created_by: userId, doc_type: "receipt", reference: receipt.receipt_number });
      expect(await balance(usd)).toBe(120);
      expect(await balance(ars)).toBe(5070);
      await db.financePaymentMethod.delete({ where: { id_method: operatorCreditMethod.id_method } });
      const { payments: _priorPayments, ...editWithoutPayments } = initial;
      expect((await callReceipt("PATCH", editWithoutPayments, groupReceiptId)).statusCode).toBe(200);
      expect(await entries()).toEqual(posted);

      const accountApi = (await import("@/pages/api/credit/account/[id]")).default;
      const entryApi = (await import("@/pages/api/credit/entry/[id]")).default;
      for (const [handler, id] of [[accountApi, usd.id_credit_account], [entryApi, posted[0].id_entry]] as const) {
        const req = request("GET");
        req.query.id = String(id);
        const out = response();
        await handler(req, out.http);
        expect(out.res.statusCode).toBe(200);
        const refreshed = out.res.body as { recentEntries?: unknown[] };
        const expected = { travel_group_receipt_id: groupReceiptId, travelGroupReceipt: { travel_group_id: groupId, travel_group_passenger_id: passengerId, agency_travel_group_receipt_id: 1 } };
        if (refreshed.recentEntries) expect(refreshed.recentEntries).toContainEqual(expect.objectContaining(expected));
        else expect(refreshed).toMatchObject(expected);
      }
      for (const method of ["PUT", "DELETE"]) {
        const req = request(method, { doc_type: "investment" });
        req.query = { id: String(posted[0].id_entry), allowLinked: "1" };
        const out = response();
        await entryApi(req, out.http);
        expect(out.res.statusCode).toBe(409);
      }

      const edit = body({ amount: 90, concept: "Recibo editado", payments: [pay(35), { amount: 55, payment_currency: "USD" }] });
      expect((await callReceipt("PATCH", edit, groupReceiptId)).statusCode).toBe(200);
      expect((await callReceipt("PATCH", edit, groupReceiptId)).statusCode).toBe(200);
      const edited = await entries();
      expect(edited).toHaveLength(1);
      expect(edited[0]).toMatchObject({ id_entry: posted[0].id_entry, concept: "Recibo editado", amount: new Prisma.Decimal(35) });
      expect(await balance(usd)).toBe(105);
      expect(await balance(ars)).toBe(70);
      const ordinaryPost = (await import("@/pages/api/credit/entry")).default;
      const ordinaryWrite = response();
      const onlyCash = body({ payments: [{ amount: 100, payment_currency: "USD" }] });
      const [reversedEdit] = await Promise.all([
        callReceipt("PATCH", onlyCash, groupReceiptId),
        ordinaryPost(request("POST", {
          account_id: usd.id_credit_account, amount: 5, currency: "USD",
          concept: "Ajuste de otro circuito", doc_type: "adjust_up",
        }), ordinaryWrite.http),
      ]);
      expect(reversedEdit.statusCode).toBe(200);
      expect(ordinaryWrite.res.statusCode).toBe(201);
      expect(await entries()).toEqual([]);
      expect(await balance(usd)).toBe(75);
      expect((await callReceipt("PATCH", edit, groupReceiptId)).statusCode).toBe(200);
      expect(await balance(usd)).toBe(110);
      expect((await callReceipt("POST", { ...initial, concept: "Intento diferente" })).statusCode).toBe(409);
      await db.creditAccount.update({ where: { id_credit_account: usd.id_credit_account }, data: { enabled: false } });
      expect((await callReceipt("DELETE", {}, groupReceiptId)).statusCode).toBe(204);
      expect((await callReceipt("POST", initial)).statusCode).toBe(409);
      expect(await entries()).toEqual([]);
      expect(await balance(usd)).toBe(75);
      expect(await db.creditEntry.findUnique({ where: { id_entry: historicEntry.id_entry } })).toEqual(historicEntry);
      expect(await db.receipt.findUnique({ where: { id_receipt: ordinary.id_receipt } })).toEqual(ordinary);
    });

    it("rejects invalid accounts and missing credit plan with no partial balance, receipt or installment changes", async () => {
      const { usd, ars, disabled, another, pay, body, balance } = await operatorCreditFixture();
      const installments = await db.travelGroupClientPayment.findMany({ where: { id_agency: agencyId } });
      for (const invalid of [
        { ...pay(50, ars), payment_currency: "USD" },
        { ...pay(50, disabled) },
        { ...pay(50), operator_id: another.id_operator },
        { ...pay(50), credit_account_id: null },
        { ...pay(50), payment_method_id: undefined },
        { ...pay(50), account_id: usd.id_credit_account },
        { ...pay(0) },
      ]) {
        const invalidResponse = await callReceipt("POST", body({ payments: [pay(50), invalid] }));
        expect(invalidResponse.statusCode, JSON.stringify(invalidResponse.body)).toBe(400);
      }
      const foreign = await db.agency.create({ data: {
        name: "TEST GROUPS FOREIGN CREDIT", legal_name: "TEST LOCAL ONLY", tax_id: `LOCAL-${randomUUID()}`,
      } });
      try {
        const operator = await db.operator.create({ data: { id_agency: foreign.id_agency, agency_operator_id: 1, name: "Operador ajeno" } });
        const account = await db.creditAccount.create({ data: {
          id_agency: foreign.id_agency, agency_credit_account_id: 1,
          operator_id: operator.id_operator, currency: "USD", balance: 1000,
        } });
        const denied = await callReceipt("POST", body({ payments: [pay(40), pay(60, account)] }));
        expect(denied.statusCode).toBe(400);
        expect(Number((await db.creditAccount.findUniqueOrThrow({ where: { id_credit_account: account.id_credit_account } })).balance)).toBe(1000);
      } finally {
        await db.agency.delete({ where: { id_agency: foreign.id_agency } });
      }
      expect((await callReceipt("POST", body({ request_key: undefined }))).statusCode).toBe(400);
      await db.agencyBillingConfig.update({ where: { id_agency: agencyId }, data: { plan_key: "basico" } });
      const denied = await callReceipt("POST", body());
      expect(denied.statusCode).toBe(403);
      expect(denied.body).toMatchObject({ code: "GROUP_RECEIPT_OPERATOR_CREDIT_FORBIDDEN" });
      expect(await db.travelGroupReceipt.count({ where: { id_agency: agencyId } })).toBe(0);
      expect(await db.travelGroupReceiptCreditRequest.count({ where: { id_agency: agencyId } })).toBe(0);
      expect(await db.creditEntry.count({ where: { id_agency: agencyId } })).toBe(0);
      expect(await balance(usd)).toBe(70);
      expect(await db.travelGroupClientPayment.findMany({ where: { id_agency: agencyId } })).toEqual(installments);
    });

    it("requires the credits grant for posting, editing and reversing even with receipt access", async () => {
      const { body, balance } = await operatorCreditFixture();
      const requestKey = randomUUID();
      const originalPayload = body({ request_key: requestKey });
      const initial = await callReceipt("POST", originalPayload);
      expect(initial.statusCode).toBe(201);
      const id = (initial.body as { receipt: { id_receipt: number } }).receipt.id_receipt;
      const user = await db.user.create({ data: {
        id_agency: agencyId, agency_user_id: 2, first_name: "Ventas", last_name: "PRUEBA",
        email: `sales-${randomUUID()}@example.invalid`, password: "NOT-A-LOGIN-CREDENTIAL", role: "vendedor",
      } });
      await db.financeConfig.create({ data: {
        id_agency: agencyId, agency_finance_config_id: 1, default_currency_code: "USD",
        section_access_rules: [{ id_user: user.id_user, sections: ["receipts"] }],
      } });
      token = await new SignJWT({ id_user: user.id_user, id_agency: agencyId, role: "gerente" })
        .setProtectedHeader({ alg: "HS256" }).setExpirationTime("5m")
        .sign(new TextEncoder().encode(secret));
      const lookup = request("GET");
      lookup.query.request_key = requestKey;
      const deniedLookup = response();
      await groupReceipts(lookup, deniedLookup.http);
      for (const denied of [
        await callReceipt("POST", body()),
        await callReceipt("POST", originalPayload),
        deniedLookup.res,
        await callReceipt("PATCH", body(), id),
        await callReceipt("DELETE", {}, id),
      ]) {
        expect(denied.statusCode, JSON.stringify(denied.body)).toBe(403);
        expect(denied.body).toMatchObject({ code: "GROUP_RECEIPT_OPERATOR_CREDIT_FORBIDDEN" });
      }
      expect(await balance()).toBe(170);
      expect((await callReceipt("GET", {})).statusCode).toBe(200);
    });

    it("keeps legacy operator credit receipts as recorded without deriving credit from their payment lines", async () => {
      const { body, pay, balance } = await operatorCreditFixture();
      const historical = await db.travelGroupReceipt.create({ data: {
        id_agency: agencyId, travel_group_id: groupId, travel_group_passenger_id: passengerId,
        client_id: clientId, client_ids: [clientId], service_refs: [900000000 + inventoryId],
        amount: 100, amount_currency: "USD", amount_string: "CIEN", concept: "Histórico",
        currency: "USD", payment_method: "Crédito operador",
        metadata: { payments: [{ amount: 100, payment_currency: "USD", payment_method_id: VIRTUAL_OPERATOR_CREDIT_METHOD_ID }] },
      } });
      const id = historical.id_travel_group_receipt;
      expect((await callReceipt("PATCH", body(), id)).statusCode).toBe(409);
      expect(await db.travelGroupReceipt.findUnique({ where: { id_travel_group_receipt: id } })).toEqual(historical);
      const { payments: _unused, ...conceptOnly } = body({ concept: "Texto actualizado" });
      expect((await callReceipt("PATCH", conceptOnly, id)).statusCode).toBe(200);
      const edited = await db.travelGroupReceipt.findUniqueOrThrow({ where: { id_travel_group_receipt: id } });
      expect(edited.metadata).toEqual(historical.metadata);
      expect(await db.creditEntry.count({ where: { id_agency: agencyId } })).toBe(0);
      expect(await balance()).toBe(70);
      expect((await callReceipt("PATCH", body({ payments: [pay(100)] }), id)).statusCode).toBe(409);
    });
    async function operatorCollections(operatorId: number) {
      const req = request("GET");
      req.query = {
        context: "operators_insights",
        origin: "groups",
        operatorId: String(operatorId),
        dateMode: "creation",
      };
      const out = response();
      await financialReport(req, out.http);
      expect(out.res.statusCode).toBe(200);
      return out.res.body as {
        items: Array<{
          money: Array<{ currency: string; operatorCollected: number }>;
        }>;
      };
    }
    it("stores a manual split, attributes it once per operator and preserves historical receipts byte for byte", async () => {
      const { refs, operators } = await receiptFixture();
      const old = await db.travelGroupReceipt.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_receipt_id: 9,
          travel_group_id: groupId,
          travel_group_passenger_id: passengerId,
          client_id: clientId,
          amount: 20,
          amount_currency: "USD",
          amount_string: "VEINTE",
          concept: "Anterior",
          currency: "Efectivo",
          service_refs: refs,
          metadata: { historical: "unchanged" },
        },
      });
      const out = response();
      const body = receiptBody(refs, {
        serviceAllocations: [
          {
            service_id: refs[0],
            amount_service: 70,
            service_currency: "USD",
            operator_id: operators[1].id_operator,
          },
          { service_id: refs[1], amount_service: 30, service_currency: "USD" },
        ],
      });
      await groupReceipts(request("POST", body), out.http);
      expect(out.res.statusCode, JSON.stringify(out.res.body)).toBe(201);
      const created = (
        out.res.body as {
          receipt: {
            id_receipt: number;
            service_allocations: Array<{ operator_id: number }>;
          };
        }
      ).receipt;
      expect(
        created.service_allocations.map((line) => line.operator_id),
      ).toEqual(operators.map((o) => o.id_operator));
      expect(
        await db.travelGroupReceipt.findUnique({
          where: { id_travel_group_receipt: old.id_travel_group_receipt },
        }),
      ).toEqual(old);
      for (const [index, amount] of [70, 30].entries())
        expect(
          (await operatorCollections(operators[index].id_operator)).items[0]
            .money,
        ).toMatchObject([{ currency: "USD", operatorCollected: amount }]);
      // A later inventory edit cannot redirect a previously recorded collection.
      await db.travelGroupInventory.update({
        where: { id_travel_group_inventory: inventoryId },
        data: {
          note: `[OFI_INV_META]${JSON.stringify({ operatorId: operators[1].id_operator })}[/OFI_INV_META]`,
        },
      });
      expect(
        (await operatorCollections(operators[0].id_operator)).items[0].money[0]
          .operatorCollected,
      ).toBe(70);
      const reportReq = request("GET");
      reportReq.query = {
        context: "balances",
        origin: "groups",
        dateMode: "creation",
      };
      const balance = response();
      await financialReport(reportReq, balance.http);
      expect(balance.res.body).toMatchObject({
        items: [
          { money: [{ currency: "USD", sale: 221, paid: 120, balance: 101 }] },
        ],
      });
      const patch = request("PATCH", { ...body, concept: "Concepto editado" });
      patch.query.receiptId = String(created.id_receipt);
      const edited = response();
      await groupReceipt(patch, edited.http);
      expect(edited.res.statusCode, JSON.stringify(edited.res.body)).toBe(200);
      expect(
        (await operatorCollections(operators[0].id_operator)).items[0].money[0]
          .operatorCollected,
      ).toBe(70);
      const historicalPatch = request("PATCH", {
        ...receiptBody(refs, {
          amount: 20,
          payments: [{ amount: 20, payment_currency: "USD" }],
        }),
        serviceAllocations: [{ service_id: refs[0], amount_service: 20 }],
      });
      historicalPatch.query.receiptId = String(old.id_travel_group_receipt);
      const blocked = response();
      await groupReceipt(historicalPatch, blocked.http);
      expect(blocked.res.statusCode).toBe(409);
      expect(
        await db.travelGroupReceipt.findUnique({
          where: { id_travel_group_receipt: old.id_travel_group_receipt },
        }),
      ).toEqual(old);
      const listed = response();
      await groupReceipts(request("GET"), listed.http);
      expect(listed.res.body).toMatchObject({
        receipts: expect.arrayContaining([
          expect.objectContaining({
            id_receipt: old.id_travel_group_receipt,
            service_allocations: [],
            service_allocations_enabled: false,
          }),
          expect.objectContaining({
            id_receipt: created.id_receipt,
            service_allocations_enabled: true,
          }),
        ]),
      });
    });
    it("leaves a new receipt unallocated unless manual amounts are explicitly supplied", async () => {
      const { refs, operators } = await receiptFixture();
      const out = response();
      await groupReceipts(request("POST", receiptBody(refs)), out.http);
      expect(out.res.statusCode, JSON.stringify(out.res.body)).toBe(201);
      expect(out.res.body).toMatchObject({
        receipt: { service_allocations: [] },
      });
      expect(
        (await operatorCollections(operators[0].id_operator)).items,
      ).toMatchObject([
        { id: groupId, money: [{ currency: "USD", operatorCollected: 0 }] },
      ]);
      expect(
        (await operatorCollections(operators[1].id_operator)).items,
      ).toMatchObject([
        { id: groupId, money: [{ currency: "USD", operatorCollected: 0 }] },
      ]);
    });
    it("records only a partial manual attribution and validates cash and converted amounts", async () => {
      const { refs, operators } = await receiptFixture();
      const bad = response();
      await groupReceipts(
        request(
          "POST",
          receiptBody(refs, {
            serviceAllocations: [
              { service_id: refs[0], amount_service: 70 },
              { service_id: refs[1], amount_service: 40 },
            ],
          }),
        ),
        bad.http,
      );
      expect(bad.res.statusCode).toBe(400);
      expect(
        await db.travelGroupReceipt.count({ where: { id_agency: agencyId } }),
      ).toBe(0);
      const out = response();
      await groupReceipts(
        request(
          "POST",
          receiptBody(refs, {
            amount: 100000,
            amountCurrency: "ARS",
            base_amount: 100,
            base_currency: "USD",
            payments: [
              { amount: 100000, payment_currency: "ARS", fee_amount: 0 },
            ],
            serviceAllocations: [
              {
                service_id: refs[0],
                amount_service: 40,
                payment_currency: "ARS",
                amount_payment: 40000,
              },
            ],
          }),
        ),
        out.http,
      );
      expect(out.res.statusCode, JSON.stringify(out.res.body)).toBe(201);
      expect(
        (await operatorCollections(operators[0].id_operator)).items[0].money[0],
      ).toMatchObject({ currency: "USD", operatorCollected: 40 });
      expect(
        (await operatorCollections(operators[1].id_operator)).items,
      ).toMatchObject([
        { id: groupId, money: [{ currency: "USD", operatorCollected: 0 }] },
      ]);
      const row = await db.travelGroupReceipt.findFirstOrThrow({
        where: { id_agency: agencyId },
      });
      const { groupReceiptCashLines } = await import("@/lib/groups/cashLines");
      expect(groupReceiptCashLines(row)).toMatchObject([
        { amount: 100000, currency: "ARS" },
      ]);
      const reportReq = request("GET");
      reportReq.query = {
        context: "balances",
        origin: "groups",
        dateMode: "creation",
      };
      const balance = response();
      await financialReport(reportReq, balance.http);
      expect(balance.res.body).toMatchObject({
        items: [{ money: [{ currency: "USD", paid: 100, balance: 121 }] }],
      });
    });
    it("keeps a linked booking available only to its own passenger in the same group", async () => {
      const context = (await import("@/pages/api/groups/[id]/finance/context"))
        .default;
      const dates = {
        departure_date: new Date("2026-12-01T12:00:00Z"),
        return_date: new Date("2026-12-10T12:00:00Z"),
      };
      const booking = await db.booking.create({
        data: {
          id_agency: agencyId,
          id_user: userId,
          titular_id: clientId,
          agency_booking_id: 1,
          travel_group_id: groupId,
          ...dates,
          clientStatus: "Pendiente",
          operatorStatus: "Pendiente",
          status: "ABIERTO",
          details: "Reserva vinculada",
          invoice_type: "B",
          pax_count: 1,
        },
      });
      const operator = await db.operator.create({
        data: {
          id_agency: agencyId,
          agency_operator_id: 1,
          name: "Operador local",
        },
      });
      const service = await db.service.create({
        data: {
          id_agency: agencyId,
          agency_service_id: 1,
          booking_id: booking.id_booking,
          id_operator: operator.id_operator,
          type: "ALOJAMIENTO",
          ...dates,
          description: "Alojamiento",
          sale_price: 120,
          cost_price: 100,
          currency: "USD",
          destination: "Norte",
          reference: "QA",
        },
      });
      const linked = await db.travelGroupPassenger.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_passenger_id: 2,
          travel_group_id: groupId,
          booking_id: booking.id_booking,
        },
      });
      const getContext = async (id: number, contextId?: number) => {
        const result = response();
        const req = request("GET");
        req.query.passengerId = String(id);
        if (contextId) req.query.contextId = String(contextId);
        await context(req, result.http);
        return result.res;
      };
      expect(
        (await getContext(linked.id_travel_group_passenger)).body,
      ).toMatchObject({
        contextKind: "booking",
        context: { id_booking: booking.id_booking },
      });
      expect((await getContext(passengerId)).body).toMatchObject({
        contextKind: "group",
      });
      expect(
        (await getContext(passengerId, booking.id_booking)).statusCode,
      ).toBe(404);
      const wrong = response();
      await groupReceipts(
        request("POST", receiptBody([service.id_service])),
        wrong.http,
      );
      expect(wrong.res.statusCode).toBe(400);
      const right = response();
      await groupReceipts(
        request(
          "POST",
          receiptBody([service.id_service], {
            passengerId: linked.id_travel_group_passenger,
          }),
        ),
        right.http,
      );
      expect(right.res.statusCode, JSON.stringify(right.res.body)).toBe(201);
    });
    it("does not turn inventory estimates into a sale and still accepts a passenger price without services", async () => {
      const ref = 900000000 + inventoryId;
      await db.travelGroupClientPayment.updateMany({
        where: { id_agency: agencyId, travel_group_passenger_id: passengerId },
        data: { status: "CANCELADA" },
      });
      await db.travelGroupInventory.update({
        where: { id_travel_group_inventory: inventoryId },
        data: { note: '[OFI_INV_META]{"saleUnitPrice":2570}[/OFI_INV_META]' },
      });
      const rejected = response();
      await groupReceipts(request("POST", receiptBody([ref])), rejected.http);
      expect(rejected.res.statusCode).toBe(400);
      expect(rejected.res.body).toMatchObject({
        code: "GROUP_FINANCE_SERVICE_NOT_ASSIGNED",
      });
      expect(
        await db.travelGroupReceipt.count({ where: { id_agency: agencyId } }),
      ).toBe(0);
      await db.travelGroupPassenger.update({
        where: { id_travel_group_passenger: passengerId },
        data: {
          metadata: {
            use_sale_total_override: true,
            sale_totals: { USD: 100 },
          },
        },
      });
      const accepted = response();
      await groupReceipts(request("POST", receiptBody([])), accepted.http);
      expect(accepted.res.statusCode).toBe(201);
      const stored = await db.travelGroupReceipt.findMany({
        where: { id_agency: agencyId },
        select: { service_refs: true },
      });
      expect(stored).toEqual([{ service_refs: [] }]);
    });

    it("reports unpriced collections separately from another passenger's outstanding balance", async () => {
      const secondClient = await db.client.create({
        data: {
          id_agency: agencyId,
          id_user: userId,
          agency_client_id: 2,
          first_name: "Segundo",
          last_name: "Pasajero de prueba",
          phone: "",
          dni_number: "99000456",
          nationality: "Argentina",
          gender: "X",
        },
      });
      const second = await db.travelGroupPassenger.create({
        data: {
          id_agency: agencyId,
          client_id: secondClient.id_client,
          agency_travel_group_passenger_id: 2,
          travel_group_id: groupId,
        },
      });
      await db.travelGroupPassenger.update({
        where: { id_travel_group_passenger: passengerId },
        data: {
          metadata: {
            payload: {
              use_sale_total_override: true,
              sale_totals: { USD: 2570 },
            },
          },
        },
      });
      for (const [index, id] of [
        passengerId,
        second.id_travel_group_passenger,
      ].entries()) {
        await db.travelGroupReceipt.create({
          data: {
            id_agency: agencyId,
            agency_travel_group_receipt_id: index + 1,
            travel_group_id: groupId,
            travel_group_passenger_id: id,
            client_id: index ? secondClient.id_client : clientId,
            amount: index ? 2000 : 1070,
            amount_string: "PRUEBA",
            amount_currency: "USD",
            currency: "USD",
            concept: "Prueba",
            service_refs: [900000000 + inventoryId],
            client_ids: [index ? secondClient.id_client : clientId],
          },
        });
      }
      const req = request("GET");
      req.query = { context: "balances" };
      const out = response();
      await financialReport(req, out.http);
      expect(out.res.statusCode).toBe(200);
      expect(out.res.body).toMatchObject({
        items: [
          {
            id: groupId,
            money: [
              {
                currency: "USD",
                sale: 2570,
                paid: 3070,
                balance: -500,
                passengerDebt: 1500,
                passengerCredit: 0,
                collectedWithoutSale: 2000,
              },
            ],
          },
        ],
      });
      const summary = (await import("@/pages/api/groups/[id]/finance/summary"))
        .default;
      const update = (
        await import("@/pages/api/groups/[id]/passengers/single-update")
      ).default;
      const assign = (
        await import("@/pages/api/groups/[id]/inventories/[inventoryId]/assign")
      ).default;
      const otherId = second.id_travel_group_passenger;
      const receipts = () =>
        db.travelGroupReceipt.findMany({
          where: { id_agency: agencyId, travel_group_id: groupId },
          orderBy: { id_travel_group_receipt: "asc" },
        });
      const original = await receipts();
      const checkSummary = async (
        sale: number,
        debt: number,
        withoutSale: number,
      ) => {
        const current = response();
        await summary(request("GET"), current.http);
        expect(current.res.statusCode, JSON.stringify(current.res.body)).toBe(
          200,
        );
        expect(current.res.body).toMatchObject({
          summary: {
            currencies: [
              {
                currency: "USD",
                assignedSale: sale,
                collected: 3070,
                passengerDebt: debt,
                passengerBalance: sale - 3070,
                passengerCredit: 0,
                collectedWithoutSale: withoutSale,
              },
            ],
          },
        });
      };
      const setPersonalPrice = async (enabled: boolean) => {
        const saved = response();
        await update(
          request("POST", {
            passengerIds: [otherId],
            metadata: {
              use_sale_total_override: enabled,
              sale_totals: { USD: 2450 },
            },
          }),
          saved.http,
        );
        expect(saved.res.statusCode, JSON.stringify(saved.res.body)).toBe(200);
      };
      await checkSummary(2570, 1500, 2000);
      await setPersonalPrice(true);
      await checkSummary(5020, 1950, 0);
      const assignment = request("POST", {
        passengerId: otherId,
        saleAmount: 2200,
      });
      assignment.query.inventoryId = String(inventoryId);
      const assigned = response();
      await assign(assignment, assigned.http);
      expect(assigned.res.statusCode, JSON.stringify(assigned.res.body)).toBe(
        201,
      );
      await checkSummary(5020, 1950, 0);
      await setPersonalPrice(false);
      await checkSummary(4770, 1700, 0);
      expect(await receipts()).toEqual(original);
    });

    it("rejects unassigned services, another group's inventory, and users without receipt permissions", async () => {
      const { refs } = await receiptFixture();
      const unassigned = await db.travelGroupInventory.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_inventory_id: 3,
          travel_group_id: groupId,
          inventory_type: "CUPO",
          label: "No asignado",
          total_qty: 10,
          currency: "USD",
          unit_cost: 10,
        },
      });
      const anotherGroup = await db.travelGroup.create({
        data: {
          id_agency: agencyId,
          id_user: userId,
          agency_travel_group_id: 2,
          name: "Otra grupal",
          type: "AGENCIA",
        },
      });
      const foreignInventory = await db.travelGroupInventory.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_inventory_id: 4,
          travel_group_id: anotherGroup.id_travel_group,
          inventory_type: "CUPO",
          label: "Otro contexto",
          total_qty: 10,
          currency: "USD",
          unit_cost: 10,
        },
      });
      for (const serviceId of [
        900000000 + unassigned.id_travel_group_inventory,
        900000000 + foreignInventory.id_travel_group_inventory,
      ]) {
        const out = response();
        await groupReceipts(
          request(
            "POST",
            receiptBody([...refs, serviceId], {
              serviceAllocations: [
                { service_id: serviceId, amount_service: 10 },
              ],
            }),
          ),
          out.http,
        );
        expect(out.res.statusCode).toBe(400);
      }
      const malformed = response();
      await groupReceipts(
        request("POST", receiptBody(refs, { serviceAllocations: null })),
        malformed.http,
      );
      expect(malformed.res.statusCode).toBe(400);
      await db.user.update({
        where: { id_user: userId },
        data: { role: "vendedor" },
      });
      const denied = response();
      await groupReceipts(
        request(
          "POST",
          receiptBody(refs, {
            serviceAllocations: [{ service_id: refs[0], amount_service: 10 }],
          }),
        ),
        denied.http,
      );
      expect(denied.res.statusCode).toBe(403);
      expect(
        await db.travelGroupReceipt.count({ where: { id_agency: agencyId } }),
      ).toBe(0);
    });
    it("keeps newly collected bulk receipts unallocated and available for a later manual adjustment", async () => {
      const payment = await db.travelGroupClientPayment.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_client_payment_id: 2,
          travel_group_id: groupId,
          travel_group_passenger_id: passengerId,
          client_id: clientId,
          service_ref: String(900000000 + inventoryId),
          concept: "Cuota de prueba",
          amount: 20,
          currency: "USD",
          due_date: new Date(),
          metadata: { record_type: "PAYMENT_INSTALLMENT" },
        },
      });
      const method = await db.financePaymentMethod.create({
        data: {
          id_agency: agencyId,
          agency_finance_payment_method_id: 1,
          name: "Efectivo",
          code: "cash",
        },
      });
      const bulkCollect = (await import("@/pages/api/groups/[id]/bulk/collect"))
        .default;
      const out = response();
      await bulkCollect(
        request("POST", {
          paymentIds: [payment.id_travel_group_client_payment],
          issue_date: todayDateKeyInBuenosAires(),
          payment_method_id: method.id_method,
        }),
        out.http,
      );
      expect(out.res.statusCode, JSON.stringify(out.res.body)).toBe(200);
      const row = await db.travelGroupReceipt.findFirstOrThrow({
        where: { id_agency: agencyId },
      });
      expect(Number(row.amount)).toBe(20);
      expect(row.metadata).toEqual({
        operator_credit_version: 1,
        service_allocations_version: 1,
        service_allocations: [],
      });
    });

    it.each(["paymentIds", "passengerIds"] as const)(
      "recovers a bulk collection selected by %s after the installments cease to be pending",
      async (selection) => {
        const bulkCollect = (
          await import("@/pages/api/groups/[id]/bulk/collect")
        ).default;
        const { method, account } = await cashFixture();
        const where = { id_agency: agencyId };
        const secondClient = await db.client.create({
          data: {
            ...where,
            id_user: userId,
            agency_client_id: 2,
            first_name: "Segundo",
            last_name: "Pasajero de prueba",
            phone: "",
            dni_number: "99000456",
            nationality: "Argentina",
            gender: "X",
          },
        });
        const secondPassenger = await db.travelGroupPassenger.create({
          data: {
            ...where,
            travel_group_id: groupId,
            agency_travel_group_passenger_id: 2,
            client_id: secondClient.id_client,
          },
        });
        const other = {
          id: secondPassenger.id_travel_group_passenger,
          client: secondClient.id_client,
        };
        await db.travelGroupClientPayment.create({
          data: {
            ...where,
            agency_travel_group_client_payment_id: 9,
            travel_group_id: groupId,
            travel_group_passenger_id: other.id,
            client_id: other.client,
            service_ref: String(900000000 + inventoryId),
            concept: "Asignación: servicio de prueba",
            amount: 121,
            currency: "USD",
            due_date: new Date(),
            metadata: { record_type: "SERVICE_ASSIGNMENT" },
          },
        });
        const installments = [
          await createTestInstallment(2, 20),
          await createTestInstallment(3, 30, other),
        ];
        const ids = installments.map(
          (row) => row.id_travel_group_client_payment,
        );
        const initial = {
          request_key: randomUUID(),
          [selection]:
            selection === "paymentIds" ? ids : [passengerId, other.id],
          issue_date: todayDateKeyInBuenosAires(),
          payment_method_id: method.id_method,
          account_id: account.id_account,
        };
        const post = async (body: Record<string, unknown> = initial) => {
          const out = response();
          await bulkCollect(request("POST", body), out.http);
          return out.res;
        };
        const [first, concurrent] = await Promise.all([post(), post()]);
        expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
        expect(concurrent.statusCode, JSON.stringify(concurrent.body)).toBe(
          200,
        );
        expect(concurrent.body).toEqual(first.body);
        expect(first.body).toMatchObject({
          ok: true,
          settled_count: 2,
          receipts_count: 2,
        });

        const receipts = await db.travelGroupReceipt.findMany({
          where,
          orderBy: { travel_group_passenger_id: "asc" },
        });
        expect(
          receipts.map((row) => [
            row.travel_group_passenger_id,
            Number(row.amount),
            row.account,
          ]),
        ).toEqual([
          [passengerId, 20, account.name],
          [other.id, 30, account.name],
        ]);
        const paid = await db.travelGroupClientPayment.findMany({
          where: { ...where, id_travel_group_client_payment: { in: ids } },
          orderBy: { agency_travel_group_client_payment_id: "asc" },
        });
        expect(paid.map((row) => [row.status, row.receipt_id])).toEqual(
          receipts.map((row) => ["PAGADA", row.id_travel_group_receipt]),
        );
        expect(
          await db.travelGroupClientPayment.count({
            where: {
              ...where,
              status: "PENDIENTE",
              metadata: {
                path: ["record_type"],
                equals: "PAYMENT_INSTALLMENT",
              },
            },
          }),
        ).toBe(0);
        expect((await post()).body).toEqual(first.body);

        const newInstallment = await createTestInstallment(4, 10);
        expect((await post()).body).toEqual(first.body);
        expect(
          await db.travelGroupClientPayment.findUnique({
            where: {
              id_travel_group_client_payment:
                newInstallment.id_travel_group_client_payment,
            },
          }),
        ).toMatchObject({ status: "PENDIENTE", receipt_id: null });
        expect(
          (await post({ ...initial, concept: "Otro cobro" })).statusCode,
        ).toBe(409);
        await db.user.update({
          where: { id_user: userId },
          data: { role: "vendedor" },
        });
        expect((await post()).statusCode).toBe(403);
        await db.user.update({
          where: { id_user: userId },
          data: { role: "gerente" },
        });

        const distinct = {
          ...initial,
          [selection]: undefined,
          paymentIds: [newInstallment.id_travel_group_client_payment],
        };
        const competing = await Promise.all([
          post({ ...distinct, request_key: randomUUID() }),
          post({ ...distinct, request_key: randomUUID() }),
        ]);
        expect(competing.filter((r) => r.statusCode === 200)).toHaveLength(1);
        expect(await db.travelGroupReceipt.count({ where })).toBe(3);
        expect(await db.creditEntry.count({ where })).toBe(0);
      },
    );

    it("replays a batch that settled installments without receipts, and keeps canceled receipt identities in other batches", async () => {
      const bulkCollect = (await import("@/pages/api/groups/[id]/bulk/collect"))
        .default;
      const { method } = await cashFixture();
      const where = { id_agency: agencyId };
      const installment = await createTestInstallment(2, 20);
      const post = async (body: Record<string, unknown>) => {
        const out = response();
        await bulkCollect(request("POST", body), out.http);
        return out.res;
      };
      const withoutReceipt = {
        request_key: randomUUID(),
        paymentIds: [installment.id_travel_group_client_payment],
        issue_date: todayDateKeyInBuenosAires(),
        createReceipts: false,
      };
      const original = await post(withoutReceipt);
      expect(original.statusCode, JSON.stringify(original.body)).toBe(200);
      expect(original.body).toMatchObject({
        settled_count: 1,
        receipts_count: 0,
        buckets: [{ receipt_id: null }],
      });
      expect((await post(withoutReceipt)).body).toEqual(original.body);
      expect(
        (await post({ ...withoutReceipt, createReceipts: true })).statusCode,
      ).toBe(409);
      expect(await db.travelGroupReceipt.count({ where })).toBe(0);

      const next = await createTestInstallment(3, 30);
      const withReceipt = {
        request_key: randomUUID(),
        paymentIds: [next.id_travel_group_client_payment],
        issue_date: todayDateKeyInBuenosAires(),
        payment_method_id: method.id_method,
      };
      const collected = await post(withReceipt);
      expect(collected.statusCode, JSON.stringify(collected.body)).toBe(200);
      const row = await db.travelGroupReceipt.findFirstOrThrow({ where });
      expect(
        (await callReceipt("DELETE", {}, row.id_travel_group_receipt))
          .statusCode,
      ).toBe(204);
      const replay = await post(withReceipt);
      expect(replay.statusCode, JSON.stringify(replay.body)).toBe(200);
      expect(replay.body).toEqual({
        ...(collected.body as object),
        reversed_receipt_ids: [row.id_travel_group_receipt],
      });
      expect(await db.travelGroupReceipt.count({ where })).toBe(0);
      expect(
        await db.travelGroupClientPayment.findUnique({
          where: {
            id_travel_group_client_payment: next.id_travel_group_client_payment,
          },
        }),
      ).toMatchObject({ status: "PENDIENTE", receipt_id: null });
    });
    it("paginates all global and verification group receipts beyond the old 200-row cutoff", async () => {
      const data = Array.from({ length: 241 }, (_, index) => ({
        id_agency: agencyId,
        agency_travel_group_receipt_id: index + 1,
        travel_group_id: groupId,
        travel_group_passenger_id: passengerId,
        client_id: clientId,
        amount: 1,
        amount_currency: "USD",
        amount_string: "UNO",
        concept: "Paginación PRUEBA",
        currency: "Efectivo",
      }));
      await db.travelGroupReceipt.createMany({ data });
      const globalReceipts = (
        await import("@/pages/api/groups/finance/receipts")
      ).default;
      for (const verification of [false, true]) {
        const ids: number[] = [];
        let cursor: number | null = null;
        do {
          const req = request("GET");
          req.query = {
            take: "200",
            ...(verification
              ? { verification_scope: "1", verification_status: "PENDING" }
              : {}),
            ...(cursor ? { cursor: String(cursor) } : {}),
          };
          const out = response();
          await globalReceipts(req, out.http);
          expect(out.res.statusCode, JSON.stringify(out.res.body)).toBe(200);
          const page = out.res.body as {
            items: Array<{ id_receipt: number }>;
            nextCursor: number | null;
          };
          ids.push(...page.items.map((row) => row.id_receipt));
          cursor = page.nextCursor;
        } while (cursor !== null);
        expect(ids).toHaveLength(241);
        expect(new Set(ids).size).toBe(241);
      }
    });
    it("rejects verification of a receipt edited in flight without losing its manual adjustment", async () => {
      const ref = 900000000 + inventoryId;
      const body = receiptBody([ref], {
        serviceAllocations: [{ service_id: ref, amount_service: 20 }],
      });
      const created = response();
      await groupReceipts(request("POST", body), created.http);
      expect(created.res.statusCode).toBe(201);
      const id = (created.res.body as { receipt: { id_receipt: number } })
        .receipt.id_receipt;
      const verify = (
        await import("@/pages/api/groups/finance/receipts/[receiptId]/verify")
      ).default;
      let entered!: () => void;
      let release!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const original = db.financeConfig.findFirst.bind(db.financeConfig);
      const spy = vi
        .spyOn(db.financeConfig, "findFirst")
        .mockImplementationOnce((args) => {
          const result = original(args);
          entered();
          return gate.then(() => result) as unknown as typeof result;
        });
      try {
        const req = request("PATCH", { status: "VERIFIED" });
        req.query.receiptId = String(id);
        const result = response();
        const verifying = verify(req, result.http);
        await started;
        const editReq = request("PATCH", {
          ...body,
          serviceAllocations: [{ service_id: ref, amount_service: 30 }],
        });
        editReq.query.receiptId = String(id);
        const edited = response();
        await groupReceipt(editReq, edited.http);
        expect(edited.res.statusCode).toBe(200);
        release();
        await verifying;
        expect(result.res.statusCode, JSON.stringify(result.res.body)).toBe(
          409,
        );
        const row = await db.travelGroupReceipt.findUniqueOrThrow({
          where: { id_travel_group_receipt: id },
        });
        expect(row.verification_status).toBe("PENDING");
        expect(row.metadata).toMatchObject({
          service_allocations: [{ amount_service: 30 }],
        });
      } finally {
        release();
        spy.mockRestore();
        db.financeConfig.findFirst = original;
      }
    });
    it("rejects a stale receipt edit after verification instead of overwriting the verification", async () => {
      const ref = 900000000 + inventoryId;
      const body = receiptBody([ref], {
        serviceAllocations: [{ service_id: ref, amount_service: 20 }],
      });
      const created = response();
      await groupReceipts(request("POST", body), created.http);
      const id = (created.res.body as { receipt: { id_receipt: number } })
        .receipt.id_receipt;
      const verify = (
        await import("@/pages/api/groups/finance/receipts/[receiptId]/verify")
      ).default;
      let entered!: () => void;
      let release!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const original = db.travelGroupPassenger.findFirst.bind(
        db.travelGroupPassenger,
      );
      const spy = vi
        .spyOn(db.travelGroupPassenger, "findFirst")
        .mockImplementationOnce((args) => {
          const result = original(args);
          entered();
          return gate.then(() => result) as unknown as typeof result;
        });
      try {
        const req = request("PATCH", {
          ...body,
          serviceAllocations: [{ service_id: ref, amount_service: 30 }],
        });
        req.query.receiptId = String(id);
        const result = response();
        const editing = groupReceipt(req, result.http);
        await started;
        const verifyReq = request("PATCH", { status: "VERIFIED" });
        verifyReq.query.receiptId = String(id);
        const verified = response();
        await verify(verifyReq, verified.http);
        expect(verified.res.statusCode, JSON.stringify(verified.res.body)).toBe(
          200,
        );
        release();
        await editing;
        expect(result.res.statusCode).toBe(409);
        const row = await db.travelGroupReceipt.findUniqueOrThrow({
          where: { id_travel_group_receipt: id },
        });
        expect(row.verification_status).toBe("VERIFIED");
        expect(row.metadata).toMatchObject({
          verification: { status: "VERIFIED" },
          service_allocations: [{ amount_service: 20 }],
        });
      } finally {
        release();
        spy.mockRestore();
        db.travelGroupPassenger.findFirst = original;
      }
    });
    it("rejects client, payment method and account IDs from another agency before recording a receipt", async () => {
      const other = await db.agency.create({
        data: {
          name: "TEST GROUPS FOREIGN REFERENCES",
          legal_name: "TEST LOCAL ONLY",
          tax_id: `LOCAL-FOREIGN-${randomUUID().slice(0, 8)}`,
        },
      });
      try {
        const client = await db.client.create({
          data: {
            id_agency: other.id_agency,
            id_user: userId,
            agency_client_id: 1,
            first_name: "Otro",
            last_name: "LOCAL",
            phone: "",
            dni_number: "99111111",
            nationality: "Argentina",
            gender: "X",
          },
        });
        const method = await db.financePaymentMethod.create({
          data: {
            id_agency: other.id_agency,
            agency_finance_payment_method_id: 1,
            name: "Otro método",
            code: "cash",
          },
        });
        const account = await db.financeAccount.create({
          data: {
            id_agency: other.id_agency,
            agency_finance_account_id: 1,
            name: "Otra cuenta",
            currency: "USD",
          },
        });
        const ref = 900000000 + inventoryId;
        for (const overrides of [
          { clientIds: [client.id_client] },
          {
            payments: [
              {
                amount: 100,
                payment_currency: "USD",
                payment_method_id: method.id_method,
              },
            ],
          },
          {
            payments: [
              {
                amount: 100,
                payment_currency: "USD",
                account_id: account.id_account,
              },
            ],
          },
        ]) {
          const out = response();
          await groupReceipts(
            request("POST", receiptBody([ref], overrides)),
            out.http,
          );
          expect(out.res.statusCode, JSON.stringify(out.res.body)).toBe(400);
        }
        expect(
          await db.travelGroupReceipt.count({ where: { id_agency: agencyId } }),
        ).toBe(0);
      } finally {
        await db.agency.delete({ where: { id_agency: other.id_agency } });
      }
    });
    function invoiceBody() {
      return {
        passengerId,
        clientId,
        services: [900000000 + inventoryId],
        tipoFactura: 6,
        invoiceDate: todayDateKeyInBuenosAires(),
        manualTotals: { total: 121, base21: 100, iva21: 21 },
        idempotencyKey: `group-local-invoice-${groupId}-${passengerId}`,
      };
    }

    async function renderPdf(
      handler: typeof invoicePdf,
      id: number,
      path?: string,
      query?: NextApiRequest["query"],
    ) {
      const chunks: Buffer[] = [];
      const output = Object.assign(
        new Writable({
          write(chunk, _encoding, done) {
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
      const finished = new Promise<void>((resolve, reject) => {
        output.once("finish", resolve);
        output.once("error", reject);
      });
      const req = request("GET");
      req.query = query ?? { id: String(id) };
      await handler(req, output as unknown as NextApiResponse);
      await finished;
      expect(output.statusCode).toBe(200);
      const bytes = Buffer.concat(chunks);
      expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
      expect(bytes.length).toBeGreaterThan(5000);
      if (path) writeFileSync(path, bytes);
      return bytes;
    }

    async function enableAutomaticInventory() {
      const tax = {
        v: 1, currency: "USD", quantity: 10, costTotal: 605, sale: 121,
        vat21: 10.5, vat105: 0, exempt: 0, other: 0, commission: "automatic",
      };
      const meta = {
        v: 1, billingMode: "AUTO", pricingMode: "MANUAL",
        costTotalPrice: 605, saleUnitPrice: 121, taxable21: 13, invoiceTax: tax,
      };
      await db.travelGroupInventory.update({
        where: { id_travel_group_inventory: inventoryId },
        data: { unit_cost: 60.5, note: `[OFI_INV_META]${JSON.stringify(meta)}[/OFI_INV_META]` },
      });
      const context = (await import("@/pages/api/groups/[id]/finance/context")).default;
      const result = response();
      const req = request("GET");
      req.query.passengerId = String(passengerId);
      req.query.invoiceTax = "1";
      await context(req, result.http);
      expect(result.res.body).toMatchObject({
        context: { services: [expect.objectContaining({
          tax_21: 0,
          inventoryTax: { revision: expect.any(String), fields: expect.objectContaining({
            tax_21: 10.5, taxableBase21: 50, commission21: 50, vatOnCommission21: 10.5,
          }) },
        })] },
      });
      const preview = result.res.body as { context: { services: { inventoryTax: { revision: string } }[] } };
      return {
        ...invoiceBody(), manualTotals: undefined,
        inventoryTaxRevisions: { [900000000 + inventoryId]: preview.context.services[0].inventoryTax.revision },
      };
    }

    it("recomputes the approved sale, recovers the same attempt and avoids repeating a full sale", async () => {
      const body = await enableAutomaticInventory();
      const first = response();
      await groupInvoices(request("POST", { ...body, tax_21: 999 }), first.http);
      expect(first.res.statusCode, JSON.stringify(first.res.body)).toBe(201);
      expect(fiscal.voucher.mock.calls[0][4][0]).toMatchObject({
        sale_price: 121, taxableBase21: 50, commission21: 50, tax_21: 10.5, vatOnCommission21: 10.5,
      });
      expect(fiscal.voucher.mock.calls[0][8]).toBeUndefined();
      const retry = response();
      await groupInvoices(request("POST", body), retry.http);
      expect(retry.res.statusCode).toBe(201);
      const again = response();
      await groupInvoices(request("POST", { ...body, idempotencyKey: randomUUID() }), again.http);
      expect(again.res.statusCode).toBe(409);
      expect(fiscal.voucher).toHaveBeenCalledTimes(1);
    });

    it("checks the passenger, assignment and agency again before issuance and keeps manual billing available", async () => {
      const body = await enableAutomaticInventory();
      async function rejectAutomatic(overrides: Record<string, unknown> = {}) {
        const blocked = response();
        await groupInvoices(request("POST", { ...body, ...overrides }), blocked.http);
        expect(blocked.res.statusCode, JSON.stringify(blocked.res.body)).toBe(409);
        expect(blocked.res.body).toMatchObject({ code: "GROUP_BILLING_TAX_REVIEW" });
        expect(fiscal.voucher).not.toHaveBeenCalled();
      }
      await rejectAutomatic({ inventoryTaxRevisions: {} });
      const current = await db.travelGroupInventory.findUniqueOrThrow({
        where: { id_travel_group_inventory: inventoryId },
      });
      const inventoryWhere = { id_travel_group_inventory: inventoryId };
      await db.travelGroupInventory.update({
        where: inventoryWhere,
        data: { note: current.note!.replace('"commission":"automatic"', '"commission":"exempt"') },
      });
      await rejectAutomatic();
      await db.travelGroupInventory.update({
        where: inventoryWhere, data: { note: current.note },
      });
      const where = { id_agency: agencyId, travel_group_passenger_id: passengerId };
      await db.travelGroupClientPayment.updateMany({ where, data: { amount: 95 } });
      await rejectAutomatic();
      await db.travelGroupClientPayment.updateMany({ where, data: { amount: 121 } });
      await db.travelGroupPassenger.update({
        where: { id_travel_group_passenger: passengerId },
        data: { metadata: { use_sale_total_override: true, sale_totals: { USD: 300 } } },
      });
      await rejectAutomatic();
      await db.travelGroupPassenger.update({
        where: { id_travel_group_passenger: passengerId }, data: { metadata: {} },
      });
      await db.serviceCalcConfig.create({
        data: { id_agency: agencyId, agency_service_calc_config_id: 1, billing_breakdown_mode: "manual" },
      });
      await rejectAutomatic();
      const manual = response();
      await groupInvoices(request("POST", invoiceBody()), manual.http);
      expect(manual.res.statusCode, JSON.stringify(manual.res.body)).toBe(201);
      expect(fiscal.voucher).toHaveBeenCalledTimes(1);
    });

    it("requires every service to be confirmed and keeps booking settings and collections separate", async () => {
      const body = await enableAutomaticInventory();
      const firstRef = 900000000 + inventoryId;
      const current = await db.travelGroupInventory.findUniqueOrThrow({
        where: { id_travel_group_inventory: inventoryId },
      });
      await db.serviceCalcConfig.create({
        data: {
          id_agency: agencyId, agency_service_calc_config_id: 1,
          billing_breakdown_mode: "auto", use_booking_sale_total: true,
        },
      });
      const second = await db.travelGroupInventory.create({
        data: {
          id_agency: agencyId, agency_travel_group_inventory_id: 2,
          travel_group_id: groupId, label: "Segundo servicio", inventory_type: "CUPO",
          total_qty: 10, currency: "USD", unit_cost: 60.5,
          note: '[OFI_INV_META]{"v":1,"saleUnitPrice":121,"taxable21":13}[/OFI_INV_META]',
        },
      });
      const secondRef = 900000000 + second.id_travel_group_inventory;
      await db.travelGroupClientPayment.create({
        data: {
          id_agency: agencyId, agency_travel_group_client_payment_id: 2,
          travel_group_id: groupId, travel_group_passenger_id: passengerId, client_id: clientId,
          service_ref: String(secondRef), concept: "Asignación: Segundo servicio",
          amount: 121, currency: "USD", due_date: new Date(),
          metadata: { record_type: "SERVICE_ASSIGNMENT" },
        },
      });
      const context = (await import("@/pages/api/groups/[id]/finance/context")).default;
      async function services(billing: boolean) {
        const result = response();
        const req = request("GET");
        req.query.passengerId = String(passengerId);
        if (billing) req.query.invoiceTax = "1";
        await context(req, result.http);
        expect(result.res.statusCode).toBe(200);
        return (result.res.body as { context: { services: {
          id_service: number; inventoryTax?: { reason?: string; revision?: string }
        }[] } }).context.services;
      }
      expect((await services(false)).every(s => !s.inventoryTax)).toBe(true);
      const preview = await services(true);
      expect(preview.find(s => s.id_service === secondRef)?.inventoryTax?.reason).toContain("Falta confirmar");
      expect(preview.find(s => s.id_service === firstRef)?.inventoryTax?.revision).toBe(body.inventoryTaxRevisions[firstRef]);
      const both = { ...body, services: [firstRef, secondRef] };
      const rejected = response();
      await groupInvoices(request("POST", both), rejected.http);
      expect(rejected.res.statusCode).toBe(409);
      expect(fiscal.voucher).not.toHaveBeenCalled();
      await db.travelGroupInventory.update({
        where: { id_travel_group_inventory: second.id_travel_group_inventory },
        data: { note: current.note },
      });
      const updated = await services(true);
      const revisions = Object.fromEntries(updated.map(s => [s.id_service, s.inventoryTax?.revision]));
      expect(revisions[secondRef]).toBeTruthy();
      expect(revisions[firstRef]).not.toBe(revisions[secondRef]);
      const { resolveGroupInvoiceSource } = await import("@/services/groups/invoiceSource");
      const { requireGroupFinanceContext } = await import("@/lib/groups/financeShared");
      const ctx = await requireGroupFinanceContext(request("GET"), response().http, { operation: "billing" });
      const resolved = await resolveGroupInvoiceSource(ctx!, passengerId, both.services, { revisions });
      expect(resolved.inventoryTaxVerified).toBe(true);
      expect(resolved.serviceDetails.map(s => s.tax_21 + s.vatOnCommission21)).toEqual([21, 21]);
    });

    it("creates and recovers a real group invoice through the ordinary ledger without creating a booking", async () => {
      const first = response();
      await groupInvoices(request("POST", invoiceBody()), first.http);
      expect(first.res.statusCode).toBe(201);
      const invoice = await db.invoice.findFirstOrThrow({
        where: { id_agency: agencyId },
        include: { InvoiceItem: true },
      });
      expect(invoice).toMatchObject({
        bookingId_booking: null,
        travel_group_id: groupId,
        travel_group_passenger_id: passengerId,
        status: "Autorizada",
        total_amount: 121,
        pto_vta: 1,
        cbte_tipo: 6,
      });
      expect(invoice.InvoiceItem[0]).toMatchObject({
        serviceId: null,
        group_service_ref: 900000000 + inventoryId,
      });
      expect(await db.booking.count({ where: { id_agency: agencyId } })).toBe(
        0,
      );
      const retry = response();
      await groupInvoices(request("POST", invoiceBody()), retry.http);
      expect(retry.res.statusCode).toBe(201);
      expect(await db.invoice.count({ where: { id_agency: agencyId } })).toBe(
        1,
      );
      expect(fiscal.voucher).toHaveBeenCalledTimes(1);
      expect(
        await db.invoiceIssuanceAttempt.findFirst({
          where: { id_agency: agencyId },
        }),
      ).toMatchObject({
        status: "PERSISTED",
        invoice_id: invoice.id_invoice,
        booking_id: null,
        travel_group_passenger_id: passengerId,
      });
    });

    it("recovers a group invoice by either request key after the issuer becomes unavailable, scoped to its passenger", async () => {
      const body = invoiceBody();
      const first = response();
      await groupInvoices(request("POST", body), first.http);
      expect(first.res.statusCode, JSON.stringify(first.res.body)).toBe(201);
      const invoice = await db.invoice.findFirstOrThrow({ where: { id_agency: agencyId } });
      const alternate = randomUUID();
      const replay = response();
      await groupInvoices(request("POST", { ...body, idempotencyKey: alternate }), replay.http);
      expect(replay.res.statusCode, JSON.stringify(replay.res.body)).toBe(201);

      fiscal.regime.mockRejectedValue(new Error("ARCA desconectada en el simulador"));
      const status = request("GET");
      status.query = { id: String(groupId), passengerId: String(passengerId), requestKey: alternate };
      const queried = response();
      await groupInvoices(status, queried.http);
      expect(queried.res.body).toMatchObject({
        success: true, attemptStatus: "PERSISTED", canStartAgain: false,
        invoices: [{ id_invoice: invoice.id_invoice }],
      });

      const recovered = response();
      await groupInvoices(request("POST", { action: "recover", passengerId, requestKey: alternate }), recovered.http);
      expect(recovered.res.statusCode).toBe(200);
      expect(recovered.res.body).toMatchObject({
        attemptStatus: "PERSISTED", invoices: [{ id_invoice: invoice.id_invoice }],
      });

      status.query.passengerId = String(passengerId + 1000000);
      const wrongPassenger = response();
      await groupInvoices(status, wrongPassenger.http);
      expect(wrongPassenger.res.body).toMatchObject({ attemptStatus: "NOT_FOUND", invoices: [] });
      expect(fiscal.voucher).toHaveBeenCalledTimes(1);
      expect(fiscal.regime).toHaveBeenCalledTimes(1);
    });

    it("uses the ordinary credit-note service and links the fiscal note to the group invoice", async () => {
      const created = response();
      await groupInvoices(request("POST", invoiceBody()), created.http);
      expect(created.res.statusCode).toBe(201);
      const invoice = await db.invoice.findFirstOrThrow({
        where: { id_agency: agencyId },
      });
      const note = response();
      await groupNotes(
        request("POST", {
          invoiceId: invoice.id_invoice,
          tipoNota: 8,
          invoiceDate: todayDateKeyInBuenosAires(),
          idempotencyKey: randomUUID(),
        }),
        note.http,
      );
      expect(note.res.statusCode).toBe(201);
      expect(
        await db.creditNote.findFirst({ where: { id_agency: agencyId } }),
      ).toMatchObject({
        invoiceId: invoice.id_invoice,
        total_amount: 121,
        status: "Autorizada",
        cbte_tipo: 8,
      });
      expect(fiscalTrace().filter((call) => call.operation === "issue")).toHaveLength(1);
      const creditNote = await db.creditNote.findFirstOrThrow({
        where: { id_agency: agencyId },
      });
      await renderPdf(
        notePdf,
        creditNote.id_credit_note,
        "/tmp/ofistur-group-note-local.pdf",
      );
    });

    it("consults the same authorized note after an ambiguous provider response and returns the persisted note and PDF on subsequent retries", async () => {
      const where = { id_agency: agencyId };
      const created = response();
      await groupInvoices(request("POST", invoiceBody()), created.http);
      expect(created.res.statusCode, JSON.stringify(created.res.body)).toBe(
        201,
      );
      const invoice = await db.invoice.findFirstOrThrow({ where });
      const invoiceVoucher = (
        invoice.payloadAfip as { voucherData: { CbteDesde: number } }
      ).voucherData;
      const initial = {
        invoiceId: invoice.id_invoice,
        tipoNota: 8,
        invoiceDate: todayDateKeyInBuenosAires(),
        idempotencyKey: randomUUID(),
      };
      const post = async (body: Record<string, unknown> = initial) => {
        const out = response();
        await groupNotes(request("POST", body), out.http);
        return out.res;
      };

      loseNextAuthorization(1);
      const ambiguous = await post();
      expect(ambiguous.statusCode, JSON.stringify(ambiguous.body)).toBe(409);
      expect(await db.creditNote.count({ where })).toBe(0);
      expect(
        await db.creditNoteIssuanceAttempt.findFirstOrThrow({ where }),
      ).toMatchObject({
        request_key: initial.idempotencyKey,
        invoice_id: invoice.id_invoice,
        issuer_cuit: "20000000001",
        issuer_environment: "testing",
        credit_note_id: null,
        prepared_payload: { voucher: { PtoVta: 1, CbteTipo: 8, CbteDesde: 1 } },
      });
      const emitted = fiscalTrace().filter(
        (call) => call.operation === "issue",
      );
      expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject({
        point: 1,
        type: 8,
        number: 1,
        payload: {
          ImpTotal: 121,
          CbtesAsoc: [{ Tipo: 6, PtoVta: 1, Nro: invoiceVoucher.CbteDesde }],
        },
      });
      const uncertain = await post();
      expect(uncertain.statusCode, JSON.stringify(uncertain.body)).toBe(409);
      expect(await db.creditNote.count({ where })).toBe(0);
      expect(
        fiscalTrace().filter((call) => call.operation === "issue"),
      ).toEqual(emitted);
      expect(
        fiscalTrace().filter((call) => call.operation === "consult"),
      ).toEqual([
        { operation: "consult", point: 1, type: 8, number: 1 },
        { operation: "consult", point: 1, type: 8, number: 1 },
      ]);

      mismatchNextAssociation();
      const wrongAssociation = await post();
      expect(
        wrongAssociation.statusCode,
        JSON.stringify(wrongAssociation.body),
      ).toBe(409);
      expect(await db.creditNote.count({ where })).toBe(0);
      expect(
        fiscalTrace().filter((call) => call.operation === "issue"),
      ).toEqual(emitted);

      const recoveredOnce = await post();
      expect(
        recoveredOnce.statusCode,
        JSON.stringify(recoveredOnce.body),
      ).toBeLessThan(300);
      const results = await Promise.all([post(), post()]);
      for (const result of results) {
        expect(result.statusCode, JSON.stringify(result.body)).toBeLessThan(
          300,
        );
      }
      const note = await db.creditNote.findFirstOrThrow({
        where,
        include: { items: true },
      });
      expect(note).toMatchObject({
        invoiceId: invoice.id_invoice,
        total_amount: 121,
        credit_number: "1",
        pto_vta: 1,
        cbte_tipo: 8,
        payloadAfip: {
          CAE: "99990000001234",
          CbtesAsoc: [{ Tipo: 6, PtoVta: 1, Nro: invoiceVoucher.CbteDesde }],
        },
        items: [{ sale_price: 121, taxableBase21: 100, tax_21: 21 }],
      });
      expect(results[1].body).toEqual(recoveredOnce.body);
      expect(results[0].body).toEqual(recoveredOnce.body);
      expect(results[0].body).toMatchObject({
        success: true,
        creditNote: { id_credit_note: note.id_credit_note },
      });
      expect(
        fiscalTrace().filter((call) => call.operation === "issue"),
      ).toEqual(emitted);
      expect(
        fiscalTrace().filter((call) => call.operation === "consult"),
      ).toEqual([
        { operation: "consult", point: 1, type: 8, number: 1 },
        { operation: "consult", point: 1, type: 8, number: 1 },
        { operation: "consult", point: 1, type: 8, number: 1 },
        { operation: "consult", point: 1, type: 8, number: 1 },
      ]);

      const recovered = results[0].body as {
        creditNote: { public_id: string };
        items: unknown[];
      };
      const closedTrace = fiscalTrace();
      const pdf = await renderPdf(notePdf, note.id_credit_note);
      expect((await post()).body).toEqual(recovered);
      const replayPdf = await renderPdf(notePdf, note.id_credit_note);
      expect(pdfPageDigests(replayPdf)).toEqual(pdfPageDigests(pdf));
      expect(fiscalTrace()).toEqual(closedTrace);
      expect((await post({ ...initial, exchangeRate: 2 })).statusCode).toBe(
        409,
      );
      const other = await anotherTestGroup();
      const outside = request("POST", initial);
      outside.query = { id: String(other.id_travel_group) };
      const wrongGroup = response();
      await groupNotes(outside, wrongGroup.http);
      expect(wrongGroup.res.statusCode).toBe(404);
      const globalCreditNotes = (await import("@/pages/api/credit-notes"))
        .default;
      const withoutKey = response();
      await globalCreditNotes(
        request("POST", { ...initial, idempotencyKey: undefined }),
        withoutKey.http,
      );
      expect(withoutKey.res.statusCode).toBe(400);
      const globalRetry = response();
      await globalCreditNotes(request("POST", initial), globalRetry.http);
      expect(globalRetry.res.body).toEqual(recovered);
      await db.user.update({
        where: { id_user: userId },
        data: { role: "vendedor" },
      });
      expect((await post()).statusCode).toBe(403);
      await db.user.update({
        where: { id_user: userId },
        data: { role: "gerente" },
      });
      expect(fiscalTrace()).toEqual(closedTrace);
      expect(
        await db.creditNote.findMany({ where, include: { items: true } }),
      ).toEqual([note]);

      const another = await post({ ...initial, idempotencyKey: randomUUID() });
      expect(another.statusCode, JSON.stringify(another.body)).toBeLessThan(
        300,
      );
      expect(await db.creditNote.count({ where })).toBe(2);
      expect(
        fiscalTrace()
          .filter((call) => call.operation === "issue")
          .map((call) => call.number),
      ).toEqual([1, 2]);
    }, 15_000);

    it("continues the identical prepared note when the provider confirms that the reserved number was never authorized", async () => {
      const invoiceResponse = response();
      await groupInvoices(request("POST", invoiceBody()), invoiceResponse.http);
      expect(invoiceResponse.res.statusCode).toBe(201);
      const where = { id_agency: agencyId };
      const invoice = await db.invoice.findFirstOrThrow({ where });
      const initial = {
        invoiceId: invoice.id_invoice,
        tipoNota: 8,
        idempotencyKey: randomUUID(),
        invoiceDate: todayDateKeyInBuenosAires(),
      };
      const post = async (body = initial) => {
        const out = response();
        await groupNotes(request("POST", body), out.http);
        return out.res;
      };

      interruptNextSubmission();
      const interrupted = await post();
      expect(interrupted.statusCode, JSON.stringify(interrupted.body)).toBe(
        409,
      );
      expect(await db.creditNote.count({ where })).toBe(0);
      const attempt = await db.creditNoteIssuanceAttempt.findFirstOrThrow({
        where,
      });
      expect(attempt).toMatchObject({
        request_key: initial.idempotencyKey,
        credit_note_id: null,
        prepared_payload: { voucher: { CbteDesde: 1 } },
      });

      const another = await post({ ...initial, idempotencyKey: randomUUID() });
      expect(another.statusCode, JSON.stringify(another.body)).toBe(409);
      const retries = await Promise.all([post(), post()]);
      expect(
        retries.some((result) => result.statusCode < 300),
        JSON.stringify(retries.map((result) => result.body)),
      ).toBe(true);
      const trace = fiscalTrace();
      const issued = trace.filter((entry) => entry.operation === "issue");
      expect(issued).toHaveLength(2);
      expect(issued[1]).toEqual(issued[0]);
      expect(
        trace
          .slice(trace.indexOf(issued[0]) + 1, trace.indexOf(issued[1]))
          .map((entry) => entry.operation),
      ).toEqual(["consult", "last"]);
      const note = await db.creditNote.findFirstOrThrow({ where });
      expect(note).toMatchObject({
        invoiceId: invoice.id_invoice,
        credit_number: "1",
        payloadAfip: { CAE: "99990000001234" },
      });
      expect(await db.creditNote.count({ where })).toBe(1);
      expect(
        await db.creditNoteIssuanceAttempt.findUnique({
          where: { id: attempt.id },
        }),
      ).toMatchObject({
        status: "PERSISTED",
        credit_note_id: note.id_credit_note,
        active_series: null,
      });
      const retry = await post();
      expect(retry.body).toMatchObject({
        success: true,
        creditNote: { id_credit_note: note.id_credit_note },
      });
      expect(fiscalTrace()).toEqual(trace);
    }, 15_000);

    it("renders the group invoice through the same PDF route and template as a reservation", async () => {
      const result = response();
      await groupInvoices(request("POST", invoiceBody()), result.http);
      expect(result.res.statusCode).toBe(201);
      const invoice = await db.invoice.findFirstOrThrow({
        where: { id_agency: agencyId },
      });
      await renderPdf(
        invoicePdf,
        invoice.id_invoice,
        "/tmp/ofistur-group-invoice-local.pdf",
      );
      const booking = await db.booking.create({
        data: {
          id_agency: agencyId,
          id_user: userId,
          titular_id: clientId,
          agency_booking_id: 1,
          clientStatus: "Pendiente",
          operatorStatus: "Pendiente",
          status: "ABIERTO",
          details: "TEST same PDF",
          invoice_type: "B",
          pax_count: 1,
          departure_date: new Date("2026-12-01T12:00:00Z"),
          return_date: new Date("2026-12-10T12:00:00Z"),
        },
      });
      const normal = await db.invoice.create({
        data: {
          ...invoice,
          id_invoice: undefined,
          agency_invoice_id: 2,
          invoice_number: "RESERVATION-LOCAL-COMPARISON",
          travel_group_id: null,
          travel_group_passenger_id: null,
          bookingId_booking: booking.id_booking,
          payloadAfip: invoice.payloadAfip as Prisma.InputJsonValue,
        },
      });
      await renderPdf(
        invoicePdf,
        normal.id_invoice,
        "/tmp/ofistur-reservation-invoice-local.pdf",
      );
    });

    it("refuses services without a passenger assignment before contacting the fiscal provider", async () => {
      await db.travelGroupClientPayment.deleteMany({
        where: { id_agency: agencyId },
      });
      const res = response();
      await groupInvoices(request("POST", invoiceBody()), res.http);
      expect(res.res.statusCode).toBe(409);
      expect(fiscal.voucher).not.toHaveBeenCalled();
      expect(await db.invoice.count({ where: { id_agency: agencyId } })).toBe(
        0,
      );
    });

    it("does not reissue historical internal group records", async () => {
      await db.travelGroupInvoice.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_invoice_id: 1,
          travel_group_id: groupId,
          travel_group_passenger_id: passengerId,
          client_id: clientId,
          invoice_number: "INTERNO-1",
          total_amount: 121,
          currency: "USD",
          status: "EMITIDA",
          type: "B",
          recipient: "PRUEBA",
          service_refs: [900000000 + inventoryId],
        },
      });
      const res = response();
      await groupInvoices(request("POST", invoiceBody()), res.http);
      expect(res.res.statusCode).toBe(409);
      expect(fiscal.voucher).not.toHaveBeenCalled();
      await db.travelGroupInvoice.deleteMany({
        where: { id_agency: agencyId },
      });
    });

    it("enforces the current role even when a previous session still says manager", async () => {
      await db.user.update({
        where: { id_user: userId },
        data: { role: "vendedor" },
      });
      const result = response();
      await groupInvoices(request("POST", invoiceBody()), result.http);
      expect(result.res.statusCode).toBe(403);
      expect(fiscal.voucher).not.toHaveBeenCalled();
    });

    it("retains a passenger's fiscal attempt history even when an attempt failed", async () => {
      await db.travelGroupClientPayment.deleteMany({
        where: { id_agency: agencyId },
      });
      await db.invoiceIssuanceAttempt.create({
        data: {
          id_agency: agencyId,
          request_key: `local-failed-${randomUUID()}`,
          item_key: "0",
          request_hash: "f".repeat(64),
          status: "FAILED",
          booking_id: null,
          travel_group_passenger_id: passengerId,
          client_id: clientId,
          currency: "DOL",
          cbte_tipo: 6,
        },
      });
      const req = request("DELETE");
      req.query.passengerId = String(passengerId);
      const result = response();
      await passengerApi(req, result.http);
      expect(result.res.statusCode).toBe(409);
      expect(
        await db.travelGroupPassenger.count({
          where: { id_travel_group_passenger: passengerId },
        }),
      ).toBe(1);
    });

    it("applies a template once, preserving paid installments and service assignments", async () => {
      const template = await db.travelGroupPaymentTemplate.create({
        data: {
          id_agency: agencyId,
          name: "TEST LOCAL",
          target_type: "AGENCIA",
          installments: [
            { label: "Seña", due_in_days: 0, amount: 50, currency: "USD" },
            { label: "Saldo", due_in_days: 10, amount: 71, currency: "USD" },
          ],
        },
      });
      // Las cuotas previas deben quedar fuera del mes de la plantilla.
      const paid = await db.travelGroupClientPayment.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_client_payment_id: 2,
          travel_group_id: groupId,
          travel_group_passenger_id: passengerId,
          client_id: clientId,
          concept: "Cuota pagada",
          amount: 10,
          currency: "USD",
          due_date: new Date("2026-11-10T03:00:00Z"),
          status: "PAGADA",
          metadata: { record_type: "PAYMENT_INSTALLMENT" },
        },
      });
      const pending = await db.travelGroupClientPayment.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_client_payment_id: 3,
          travel_group_id: groupId,
          travel_group_passenger_id: passengerId,
          client_id: clientId,
          concept: "Cuota anterior",
          amount: 20,
          currency: "USD",
          due_date: new Date("2026-11-20T03:00:00Z"),
          metadata: { record_type: "PAYMENT_INSTALLMENT" },
        },
      });
      await db.agencyCounter.update({
        where: {
          id_agency_key: {
            id_agency: agencyId,
            key: "travel_group_client_payment",
          },
        },
        data: { next_value: 4 },
      });
      const body = {
        passengerIds: [passengerId],
        templateId: template.id_travel_group_payment_template,
        template_base_date: "2026-12-01",
        replacePending: true,
        requestKey: `local-template-${randomUUID()}`,
      };
      const first = response();
      await paymentPlans(request("POST", body), first.http);
      expect(first.res.statusCode).toBe(201);
      expect(first.res.body).toMatchObject({
        created_count: 2,
        cancelled_pending_count: 1,
        replayed: false,
      });
      const retry = response();
      await paymentPlans(request("POST", body), retry.http);
      expect(retry.res.statusCode).toBe(201);
      expect(retry.res.body).toMatchObject({
        created_count: 2,
        replayed: true,
      });
      const rows = await db.travelGroupClientPayment.findMany({
        where: { id_agency: agencyId },
        orderBy: { agency_travel_group_client_payment_id: "asc" },
      });
      expect(rows).toHaveLength(5);
      expect(
        rows.find(
          (row) =>
            row.id_travel_group_client_payment ===
            paid.id_travel_group_client_payment,
        )?.status,
      ).toBe("PAGADA");
      expect(
        rows.find(
          (row) =>
            row.id_travel_group_client_payment ===
            pending.id_travel_group_client_payment,
        )?.status,
      ).toBe("CANCELADA");
      expect(rows[0]).toMatchObject({
        concept: "Asignación: Servicio PRUEBA",
        status: "PENDIENTE",
      });
      expect(rows.slice(-2).map((row) => row.due_date.toISOString())).toEqual([
        "2026-12-01T03:00:00.000Z",
        "2026-12-11T03:00:00.000Z",
      ]);
      const changed = response();
      await paymentPlans(
        request("POST", { ...body, template_base_date: "2026-12-02" }),
        changed.http,
      );
      expect(changed.res.statusCode).toBe(409);
      expect(
        await db.travelGroupClientPayment.count({
          where: { id_agency: agencyId },
        }),
      ).toBe(5);
      const globalReq = request("GET");
      globalReq.query = { origin: "groups", take: "1" };
      const report = response();
      await globalPlans(globalReq, report.http);
      expect(report.res.statusCode).toBe(200);
      const page = report.res.body as {
        items: unknown[];
        groupItems: Array<{ id: number; groupId: number; concept: string }>;
        nextGroupCursor: number;
      };
      expect(page.items).toEqual([]);
      expect(page.groupItems).toHaveLength(1);
      expect(page.groupItems[0]).toMatchObject({
        groupId,
        concept: "Plan masivo de grupal",
      });
      expect(page.nextGroupCursor).toBe(page.groupItems[0].id);
      globalReq.query = {
        origin: "groups",
        take: "100",
        groupCursor: String(page.nextGroupCursor),
      };
      const rest = response();
      await globalPlans(globalReq, rest.http);
      const next = rest.res.body as typeof page;
      expect(next.groupItems).toHaveLength(3);
      expect(
        next.groupItems.some((row) => row.concept?.startsWith("Asignación:")),
      ).toBe(false);
      const standard = response();
      const standardReq = request("GET");
      standardReq.query = {};
      await globalPlans(standardReq, standard.http);
      expect(standard.res.body).toMatchObject({ items: [], groupItems: [] });
      const events = response();
      const calendarReq = request("GET");
      calendarReq.query = {
        origin: "groups",
        context: "finance",
        financeKinds: "client_payments",
        financeStatuses: "PENDIENTE,PAGADA,CANCELADA,VENCIDA",
        dueFrom: "2026-12-01",
        dueTo: "2026-12-31",
      };
      await calendar(calendarReq, events.http);
      expect(events.res.statusCode).toBe(200);
      const calendarRows = events.res.body as Array<{
        id: string;
        extendedProps: { groupId: number; kind: string };
      }>;
      expect(calendarRows).toHaveLength(2);
      expect(calendarRows.map((event) => event.id).sort()).toEqual(
        rows
          .slice(-2)
          .map((row) => `group-plan-${row.id_travel_group_client_payment}`)
          .sort(),
      );
      expect(
        calendarRows.every(
          (event) =>
            event.extendedProps.groupId === groupId &&
            event.extendedProps.kind === "client_payment",
        ),
      ).toBe(true);
    });

    it("includes group client activity only when requested and uses the complete group's creation date", async () => {
      await db.travelGroup.update({
        where: { id_travel_group: groupId },
        data: { created_at: new Date("2026-01-15T12:00:00Z") },
      });
      await db.booking.create({
        data: {
          id_agency: agencyId,
          id_user: userId,
          titular_id: clientId,
          agency_booking_id: 1,
          clientStatus: "Pendiente",
          operatorStatus: "Pendiente",
          status: "ABIERTO",
          details: "TEST ordinary",
          invoice_type: "B",
          pax_count: 1,
          departure_date: new Date("2026-12-01T12:00:00Z"),
          return_date: new Date("2026-12-10T12:00:00Z"),
          sale_totals: { USD: 200 },
        },
      });
      const read = async (query: Record<string, string>) => {
        const result = response();
        const req = request("GET");
        req.query = query;
        await clientsPanel(req, result.http);
        expect(result.res.statusCode).toBe(200);
        return result.res.body as {
          items: Array<{
            summary: {
              bookings: {
                bookings_total: number;
                sale_amounts: Record<string, number>;
                recent_bookings: Array<{
                  travel_group_id?: number;
                  creation_date: string;
                }>;
              };
            };
          }>;
          kpis: { sale_amounts: Record<string, number> };
        };
      };
      const ordinary = await read({});
      expect(ordinary.items[0].summary.bookings.bookings_total).toBe(1);
      expect(ordinary.kpis.sale_amounts.USD).toBe(200);
      const groups = await read({
        origin: "groups",
        date_mode: "creation",
        from: "2026-01-01",
        to: "2026-01-31",
      });
      expect(groups.items[0].summary.bookings).toMatchObject({
        bookings_total: 1,
        sale_amounts: { USD: 121 },
      });
      expect(groups.items[0].summary.bookings.recent_bookings[0]).toMatchObject(
        { travel_group_id: groupId, creation_date: "2026-01-15" },
      );
      expect(
        (
          await read({
            origin: "groups",
            date_mode: "creation",
            from: "2026-11-01",
            to: "2026-11-30",
          })
        ).items,
      ).toEqual([]);
      const combined = await read({ origin: "all" });
      expect(combined.kpis.sale_amounts.USD).toBe(321);
      expect(combined.items[0].summary.bookings.bookings_total).toBe(2);
      const booking = await db.booking.findFirstOrThrow({
        where: { id_agency: agencyId },
      });
      await db.travelGroupPassenger.update({
        where: { id_travel_group_passenger: passengerId },
        data: { booking_id: booking.id_booking },
      });
      const guarded = response();
      const combinedReq = request("GET");
      combinedReq.query = { origin: "all" };
      await clientsPanel(combinedReq, guarded.http);
      expect(guarded.res.statusCode).toBe(409);
      const report = response();
      const reportReq = request("GET");
      reportReq.query = { context: "balances", origin: "all" };
      await financialReport(reportReq, report.http);
      expect(report.res.statusCode).toBe(409);
    });

    it("reports actual group balances and operator movements without allocating passenger receipts to providers", async () => {
      await db.travelGroup.update({
        where: { id_travel_group: groupId },
        data: { created_at: new Date("2026-01-15T12:00:00Z") },
      });
      await db.travelGroupReceipt.create({
        data: {
          id_agency: agencyId,
          agency_travel_group_receipt_id: 1,
          travel_group_id: groupId,
          travel_group_passenger_id: passengerId,
          client_id: clientId,
          amount: 20,
          amount_string: "VEINTE",
          amount_currency: "USD",
          currency: "USD",
          concept: "Seña PRUEBA",
          service_refs: [900000000 + inventoryId],
          client_ids: [clientId],
        },
      });
      const operator = await db.operator.create({
        data: {
          id_agency: agencyId,
          agency_operator_id: 1,
          name: "Proveedor LOCAL",
        },
      });
      const other = await db.operator.create({
        data: {
          id_agency: agencyId,
          agency_operator_id: 2,
          name: "Proveedor LOCAL",
        },
      });
      for (const [index, op] of [operator, other].entries()) {
        await db.travelGroupOperatorPayment.create({
          data: {
            id_agency: agencyId,
            agency_travel_group_operator_payment_id: index + 1,
            travel_group_id: groupId,
            operator_id: op.id_operator,
            category: "Operador",
            description: "Pago PRUEBA",
            amount: index ? 99 : 10,
            currency: "USD",
          },
        });
        await db.travelGroupOperatorDue.create({
          data: {
            id_agency: agencyId,
            agency_travel_group_operator_due_id: index + 1,
            travel_group_id: groupId,
            operator_id: op.id_operator,
            concept: "Vencimiento PRUEBA",
            amount: index ? 99 : 50,
            currency: "USD",
            due_date: new Date("2026-12-10T03:00:00Z"),
          },
        });
      }
      const read = async (query: Record<string, string>) => {
        const req = request("GET");
        req.query = {
          dateMode: "creation",
          from: "2026-01-01",
          to: "2026-01-31",
          ...query,
        };
        const result = response();
        await financialReport(req, result.http);
        expect(result.res.statusCode).toBe(200);
        return result.res.body as {
          items: Array<{
            id: number;
            creationDate: string;
            money: Array<Record<string, number | string>>;
          }>;
        };
      };
      const balances = await read({ context: "balances" });
      expect(balances.items[0]).toMatchObject({
        id: groupId,
        creationDate: "2026-01-15",
        money: [{ currency: "USD", sale: 121, paid: 20, balance: 101 }],
      });
      expect(
        (
          await read({
            context: "balances",
            from: "2026-11-01",
            to: "2026-11-30",
          })
        ).items,
      ).toEqual([]);
      expect(
        (await read({ context: "earnings", minPaidPct: "40" })).items,
      ).toEqual([]);
      expect(
        (await read({ context: "earnings", minPaidPct: "10" })).items,
      ).toHaveLength(1);
      const operators = await read({
        context: "operators_insights",
        operatorId: String(operator.id_operator),
      });
      expect(operators.items[0].money).toEqual([
        {
          currency: "USD",
          operatorCollected: 0,
          operatorPaid: 10,
          operatorDue: 50,
        },
      ]);
      expect(await db.booking.count({ where: { id_agency: agencyId } })).toBe(
        0,
      );
    });

    describe("operator detail for group finance and operator insights", () => {
      let operatorDetailApi: ApiHandler;
      let paymentsApi: ApiHandler;
      let paymentApi: ApiHandler;
      let duesApi: ApiHandler;
      let dueApi: ApiHandler;
      let scenario: Awaited<ReturnType<typeof seedGroupOperatorDetail>>;

      beforeAll(async () => {
        operatorDetailApi = (
          await import("@/pages/api/groups/[id]/finance/operator-detail")
        ).default;
        paymentsApi = (
          await import("@/pages/api/groups/[id]/finance/operator-payments")
        ).default;
        paymentApi = (
          await import(
            "@/pages/api/groups/[id]/finance/operator-payments/[paymentId]"
          )
        ).default;
        duesApi = (await import("@/pages/api/groups/[id]/finance/operator-dues"))
          .default;
        dueApi = (
          await import("@/pages/api/groups/[id]/finance/operator-dues/[dueId]")
        ).default;
      });

      beforeEach(async () => {
        scenario = await seedGroupOperatorDetail(db, { agencyId, userId, groupId });
      });

      async function call(
        handler: ApiHandler,
        status: number,
        options: {
          method?: string;
          body?: Record<string, unknown>;
          query?: Record<string, string>;
          auth?: string;
        } = {},
      ) {
        const req = request(options.method ?? "GET", options.body);
        req.query = { ...req.query, ...options.query };
        if (options.auth != null) req.cookies = { token: options.auth };
        const result = response();
        await handler(req, result.http);
        expect(result.res.statusCode, JSON.stringify(result.res.body)).toBe(status);
        return result.res.body;
      }

      async function read(query?: Record<string, string>, auth?: string) {
        return (await call(operatorDetailApi, 200, {
          query,
          auth,
        })) as GroupOperatorDetailResponse;
      }

      async function createPayment(body: Record<string, unknown>) {
        const payment = await call(paymentsApi, 201, { method: "POST", body });
        return (payment as { id_investment: number }).id_investment;
      }

      async function createDueFromForm() {
        const output = (await call(duesApi, 201, {
          method: "POST",
          body: scenario.dueFromForm,
        })) as {
          due: { id_due: number; service_ref: string; operator_id: number | null };
        };
        expect(output.due.service_ref).toBe(String(scenario.dueFromForm.serviceId));
        return output.due.id_due;
      }

      it("reconciles costs, transfers, imputed amounts and dated dues against real persisted IDs", async () => {
        const {
          inventory,
          dues,
          payments,
          serviceId,
          operatorId,
          otherOperatorId,
          north,
          south,
        } = scenario;
        const usd = await createPayment(scenario.usdPayment);
        const ars = await createPayment(scenario.arsPayment);
        const unassigned = await createPayment(scenario.unassignedPayment);
        const dueFromForm = await createDueFromForm();
        const details = await read();
        expect(details).toMatchObject({
          agencyId,
          group: { id: groupId, number: 1, publicId: expect.any(String) },
          departures: expect.arrayContaining([
            expect.objectContaining({ id: north, name: "Salida Norte QA" }),
            expect.objectContaining({ id: south, name: "Salida Sur QA" }),
          ]),
        });
        expect(details.operators.map(({ id }) => id).sort()).toEqual(
          [operatorId, otherOperatorId].sort(),
        );
        const alfa = details.operators.find((entry) => entry.id === operatorId)!;
        const beta = details.operators.find(
          (entry) => entry.id === otherOperatorId,
        )!;
        const services = new Map(
          alfa.services.map((service) => [service.id, service]),
        );
        expect([...services.keys()].sort()).toEqual(
          [inventory.hotel, inventory.dormant, inventory.bus, inventory.missingCost]
            .map(serviceId)
            .sort(),
        );
        expect(services.get(serviceId(inventory.hotel))).toMatchObject({
          recordId: inventory.hotel.id_travel_group_inventory,
          number: 21,
          source: "inventory",
          departureId: north,
          quantity: 3,
          unitCost: 99.99,
          cost: 300,
          costSource: "inventory_total",
          currency: "USD",
          paid: [{ currency: "USD", amount: 90 }],
          pendingDues: [{ currency: "USD", amount: 215 }],
          costBalance: 210,
        });
        expect(services.get(serviceId(inventory.dormant))).toMatchObject({
          quantity: 2,
          unitCost: 25,
          cost: 50,
          costSource: "inventory_unit",
          paid: [],
          pendingDues: [],
          costBalance: 50,
        });
        expect(services.get(serviceId(inventory.bus))).toMatchObject({
          currency: "ARS",
          cost: 36000,
          paid: [],
          pendingDues: [{ currency: "ARS", amount: 9000 }],
          costBalance: 36000,
        });
        expect(services.get(serviceId(inventory.missingCost))).toMatchObject({
          departureId: null,
          quantity: 4,
          unitCost: null,
          cost: null,
          costSource: null,
          costBalance: null,
        });
        expect(beta.services.map(({ id }) => id)).toEqual([
          serviceId(inventory.otherOperator),
        ]);
        expect(beta.payments).toEqual([]);
        expect(beta.dues.map(({ id }) => id)).toEqual([
          dues.otherDue.id_travel_group_operator_due,
        ]);

        const paymentRows = new Map(alfa.payments.map((item) => [item.id, item]));
        expect([...paymentRows.keys()].sort()).toEqual(
          [
            usd,
            ars,
            unassigned,
            payments.historical.id_travel_group_operator_payment,
          ].sort(),
        );
        expect(paymentRows.get(usd)).toMatchObject({
          departureId: north,
          cash: [{ currency: "USD", amount: 100 }],
          allocations: [
            {
              serviceId: serviceId(inventory.hotel),
              amountPayment: 60,
              paymentCurrency: "USD",
              amountService: 60,
              serviceCurrency: "USD",
            },
          ],
          unallocated: { currency: "USD", amount: 35 },
        });
        expect(paymentRows.get(ars)).toMatchObject({
          cash: [{ currency: "ARS", amount: 40000 }],
          allocations: [
            {
              serviceId: serviceId(inventory.hotel),
              amountPayment: 30000,
              paymentCurrency: "ARS",
              amountService: 30,
              serviceCurrency: "USD",
              fxRate: 1000,
            },
          ],
          unallocated: { currency: "ARS", amount: 9000 },
        });
        expect(paymentRows.get(unassigned)).toMatchObject({
          allocations: [],
          unallocated: { currency: "USD", amount: 19 },
        });
        expect(
          paymentRows.get(payments.historical.id_travel_group_operator_payment),
        ).toMatchObject({
          serviceRefs: [serviceId(inventory.hotel)],
          allocations: [],
          unallocated: { currency: "USD", amount: 27 },
        });
        const dueRows = new Map(alfa.dues.map((item) => [item.id, item]));
        for (const [due, status, state, amount] of [
          [dues.overdue, "PENDIENTE", "overdue", 45],
          [dues.upcoming, "PENDIENTE", "pending", 100],
          [dues.paid, "PAGADA", "paid", 80],
          [dues.paidLegacy, "PAGADO", "paid", 81],
          [dues.cancelled, "CANCELADA", "cancelled", 900],
          [dues.partial, "PARCIAL", "pending", 70],
        ] as const) {
          expect(dueRows.get(due.id_travel_group_operator_due)).toMatchObject({
            number: due.agency_travel_group_operator_due_id,
            serviceId: serviceId(inventory.hotel),
            status,
            state,
            amount,
            currency: "USD",
            departureId: north,
          });
        }
        expect(dueRows.get(dueFromForm)).toMatchObject({
          serviceId: serviceId(inventory.bus),
          amount: 9000,
          currency: "ARS",
          departureId: south,
        });
        expect(
          dueRows.get(dues.noService.id_travel_group_operator_due),
        ).toMatchObject({ serviceRef: null, serviceId: null, amount: 31 });
        expect(
          dueRows.get(dues.wrongRef.id_travel_group_operator_due),
        ).toMatchObject({
          serviceRef: String(serviceId(inventory.sibling)),
          serviceId: null,
          amount: 13,
        });
        expect(dueRows.has(dues.looseRef.id_travel_group_operator_due)).toBe(false);

        expect(alfa.money).toHaveLength(2);
        expect(alfa.money).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              currency: "USD",
              cost: 350,
              operatorPaid: 146,
              operatorDue: 259,
            }),
            expect.objectContaining({
              currency: "ARS",
              cost: 36000,
              operatorPaid: 40000,
              operatorDue: 9000,
            }),
          ]),
        );
      });

      it("filters by group, departure, operator and report dates and refreshes after payment and due changes", async () => {
        const {
          north,
          south,
          inventory,
          dues,
          serviceId,
          operatorId,
          secondGroupId,
          day,
        } = scenario;
        const paymentId = await createPayment(scenario.usdPayment);
        const dueId = await createDueFromForm();
        const selected = { operatorId: String(operatorId) };
        const northOnly = await read({ ...selected, scope: `departure:${north}` });
        expect(northOnly.operators).toHaveLength(1);
        expect(northOnly.operators[0].services.map(({ id }) => id).sort()).toEqual(
          [serviceId(inventory.hotel), serviceId(inventory.dormant)].sort(),
        );
        expect(
          northOnly.operators[0].dues.every((item) => item.departureId === north),
        ).toBe(true);
        const southOnly = await read({ ...selected, scope: `departure:${south}` });
        expect(southOnly.operators[0].services.map(({ id }) => id)).toEqual([
          serviceId(inventory.bus),
        ]);
        expect(southOnly.operators[0].dues.map(({ id }) => id)).toEqual([dueId]);
        expect(southOnly.operators[0].payments).toEqual([]);
        expect(
          (await read({ ...selected, scope: "group" })).operators[0].services.map(
            ({ id }) => id,
          ),
        ).toEqual([serviceId(inventory.missingCost)]);

        const panelQuery = {
          ...selected,
          context: "operators_insights",
          from: day(-10).toISOString().slice(0, 10),
          to: day(0).toISOString().slice(0, 10),
          dateMode: "creation",
        };
        const panel = await read(panelQuery);
        expect(panel.group.id).toBe(groupId);
        expect(panel.operators.map(({ id }) => id)).toEqual([operatorId]);
        const summary = (await call(financialReport, 200, {
          query: panelQuery,
        })) as {
          items: Array<{
            id: number;
            money: Array<{
              currency: string;
              operatorPaid: number;
              operatorDue: number;
            }>;
          }>;
        };
        expect(summary.items.map(({ id }) => id).sort()).toEqual(
          [groupId, secondGroupId].sort(),
        );
        expect(summary.items.find(({ id }) => id === groupId)?.money).toEqual(
          expect.arrayContaining(
            panel.operators[0].money.map(
              ({ currency, operatorPaid, operatorDue }) =>
                expect.objectContaining({ currency, operatorPaid, operatorDue }),
            ),
          ),
        );
        const sibling = await read({ ...panelQuery, id: String(secondGroupId) });
        expect(sibling.operators[0].services.map(({ id }) => id)).toEqual([
          serviceId(inventory.sibling),
        ]);
        expect(sibling.operators[0].money).toEqual([
          expect.objectContaining({
            cost: 60,
            currency: "USD",
            operatorPaid: 14,
            operatorDue: 0,
          }),
        ]);
        await call(operatorDetailApi, 400, {
          query: { ...panelQuery, from: "2026-02-30" },
        });

        const paymentQuery = { paymentId: String(paymentId) };
        await call(paymentApi, 200, {
          method: "PATCH",
          query: paymentQuery,
          body: { allocations: scenario.allocation(75, 75, "USD") },
        });
        const hotel = (detail: GroupOperatorDetailResponse) =>
          detail.operators[0].services.find(
            ({ id }) => id === serviceId(inventory.hotel),
          );
        expect(hotel(await read(selected))).toMatchObject({
          paid: [{ currency: "USD", amount: 75 }],
          costBalance: 225,
          pendingDues: [{ currency: "USD", amount: 215 }],
        });
        const overdueQuery = {
          dueId: String(dues.overdue.id_travel_group_operator_due),
        };
        await call(dueApi, 200, {
          method: "PUT",
          query: overdueQuery,
          body: { status: "PAGADA" },
        });
        await call(dueApi, 200, {
          method: "PUT",
          query: { dueId: String(dues.upcoming.id_travel_group_operator_due) },
          body: { status: "CANCELADA" },
        });
        await call(dueApi, 204, {
          method: "DELETE",
          query: { dueId: String(dueId) },
        });
        await call(paymentApi, 204, { method: "DELETE", query: paymentQuery });
        const updated = await read(selected);
        expect(hotel(updated)).toMatchObject({
          paid: [],
          costBalance: 300,
          pendingDues: [{ currency: "USD", amount: 70 }],
        });
        expect(
          updated.operators[0].payments.some(({ id }) => id === paymentId),
        ).toBe(false);
        expect(updated.operators[0].dues.some(({ id }) => id === dueId)).toBe(
          false,
        );
        expect(updated.operators[0].dues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: dues.overdue.id_travel_group_operator_due,
              state: "paid",
            }),
            expect.objectContaining({
              id: dues.upcoming.id_travel_group_operator_due,
              state: "cancelled",
            }),
          ]),
        );
        expect(updated.operators[0].money).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              currency: "USD",
              operatorPaid: 27,
              operatorDue: 114,
            }),
            expect.objectContaining({
              currency: "ARS",
              operatorPaid: 0,
              operatorDue: 0,
            }),
          ]),
        );
      });

      it("isolates agency data and applies the finance grant for the caller's entry point", async () => {
        const { operatorId } = scenario;
        const {
          group: { publicId },
        } = await read();
        const vendor = await db.user.create({
          data: {
            id_agency: agencyId,
            agency_user_id: 2,
            first_name: "QA",
            last_name: "Ventas",
            email: `detail-sales-${randomUUID()}@example.invalid`,
            password: "NOT-A-LOGIN-CREDENTIAL",
            role: "vendedor",
          },
        });
        const reader = await db.user.create({
          data: {
            id_agency: agencyId,
            agency_user_id: 3,
            first_name: "QA",
            last_name: "Analista",
            email: `detail-insights-${randomUUID()}@example.invalid`,
            password: "NOT-A-LOGIN-CREDENTIAL",
            role: "vendedor",
          },
        });
        const paymentsReader = await db.user.create({
          data: {
            id_agency: agencyId,
            agency_user_id: 4,
            first_name: "QA",
            last_name: "Pagos",
            email: `detail-payments-${randomUUID()}@example.invalid`,
            password: "NOT-A-LOGIN-CREDENTIAL",
            role: "vendedor",
          },
        });
        await db.financeConfig.create({
          data: {
            id_agency: agencyId,
            agency_finance_config_id: 1,
            default_currency_code: "USD",
            section_access_rules: [
              { id_user: reader.id_user, sections: ["operators_insights"] },
              { id_user: paymentsReader.id_user, sections: ["operator_payments"] },
            ],
          },
        });
        async function authFor(user: {
          id_user: number;
          id_agency: number;
          role: string;
        }) {
          return new SignJWT({
            id_user: user.id_user,
            id_agency: user.id_agency,
            role: user.role,
          })
            .setProtectedHeader({ alg: "HS256" })
            .setExpirationTime("5m")
            .sign(new TextEncoder().encode(secret));
        }
        const panel = {
          context: "operators_insights",
          operatorId: String(operatorId),
        };
        const vendorAuth = await authFor(vendor);
        const panelAuth = await authFor(reader);
        const paymentsAuth = await authFor(paymentsReader);
        await call(operatorDetailApi, 401, { auth: "" });
        await call(operatorDetailApi, 403, { auth: vendorAuth });
        await call(operatorDetailApi, 403, { auth: vendorAuth, query: panel });
        await call(operatorDetailApi, 403, { auth: panelAuth });
        expect(
          (await read(panel, panelAuth)).operators.map(({ id }) => id),
        ).toEqual([operatorId]);
        await call(operatorDetailApi, 403, { auth: paymentsAuth, query: panel });
        const paymentsOnly = await read(
          { operatorId: String(operatorId) },
          paymentsAuth,
        );
        expect(paymentsOnly.operators[0].money).toHaveLength(2);
        expect(
          paymentsOnly.operators[0].money.every(
            (row) => !("operatorCollected" in row),
          ),
        ).toBe(true);

        const marker = `TEST GROUPS other agency ${randomUUID()}`;
        const foreign = await db.agency.create({
          data: {
            name: marker,
            tax_id: marker,
            legal_name: "TEST LOCAL ONLY",
            email: `${randomUUID()}@example.invalid`,
          },
        });
        const foreignScope = { id_agency: foreign.id_agency };
        try {
          await db.agencyBillingConfig.create({
            data: {
              ...foreignScope,
              agency_billing_config_id: 1,
              plan_key: "medio",
              billing_users: 3,
              currency: "USD",
              start_date: new Date(),
            },
          });
          const manager = await db.user.create({
            data: {
              ...foreignScope,
              agency_user_id: 1,
              first_name: "QA",
              last_name: "Foráneo",
              email: `detail-foreign-${randomUUID()}@example.invalid`,
              password: "NOT-A-LOGIN-CREDENTIAL",
              role: "gerente",
            },
          });
          const foreignOperator = await db.operator.create({
            data: {
              ...foreignScope,
              agency_operator_id: 1,
              name: "Operador Alfa QA",
            },
          });
          const foreignAuth = await authFor(manager);
          await call(operatorDetailApi, 404, { auth: foreignAuth });
          await call(operatorDetailApi, 404, {
            auth: foreignAuth,
            query: { id: publicId! },
          });
          await call(operatorDetailApi, 404, {
            query: { ...panel, operatorId: String(foreignOperator.id_operator) },
          });
          const foreignDue = await db.travelGroupOperatorDue.create({
            data: {
              ...foreignScope,
              travel_group_id: groupId,
              operator_id: operatorId,
              amount: 900000,
              currency: "USD",
              concept: "Dato ajeno QA",
              due_date: scenario.day(1),
            },
          });
          const own = await read(panel);
          expect(
            own.operators[0].dues.some(
              ({ id }) => id === foreignDue.id_travel_group_operator_due,
            ),
          ).toBe(false);
        } finally {
          expect(
            (await db.agency.findUniqueOrThrow({ where: foreignScope })).name,
          ).toBe(marker);
          await db.travelGroupOperatorDue.deleteMany({ where: foreignScope });
          await db.agency.delete({ where: foreignScope });
        }
      });

      it("counts a shared service once and admits a legacy booking only when its group link is unambiguous", async () => {
        const {
          day,
          inventory,
          operatorId,
          north,
          south,
          secondGroupId,
          serviceId,
        } = scenario;
        const generalService = inventory.missingCost;
        const generalId = serviceId(generalService);
        await db.travelGroupInventory.update({
          where: {
            id_travel_group_inventory: generalService.id_travel_group_inventory,
          },
          data: { unit_cost: 25 },
        });
        await createPayment({
          ...scenario.usdPayment,
          amount: 25,
          payment_fee_amount: 0,
          allocations: [
            { ...scenario.allocation(25, 25, "USD")[0], service_id: generalId },
          ],
        });
        const getOperator = async (query: Record<string, string> = {}) =>
          (await read({ operatorId: String(operatorId), ...query })).operators[0];
        const general = await getOperator({ scope: "group" });
        expect(general.services).toMatchObject([
          {
            id: generalId,
            inScope: true,
            cost: 100,
            paid: [],
            paidForCost: 25,
            costBalance: 75,
          },
        ]);
        const northOnly = await getOperator({ scope: `departure:${north}` });
        expect(northOnly.services.find(({ id }) => id === generalId)).toMatchObject(
          {
            inScope: false,
            paid: [{ currency: "USD", amount: 25 }],
            costBalance: null,
          },
        );
        expect(
          northOnly.money.find(({ currency }) => currency === "USD")?.cost,
        ).toBe(350);
        const southDay = day(40).toISOString().slice(0, 10);
        const travel = await getOperator({
          context: "operators_insights",
          dateMode: "travel",
          from: southDay,
          to: southDay,
        });
        expect(travel.services.map(({ id }) => id)).toEqual([
          serviceId(inventory.bus),
        ]);
        expect(travel.services[0].departureId).toBe(south);
        expect(travel.payments).toEqual([]);

        const booking = await db.booking.create({
          data: {
            id_agency: agencyId,
            id_user: userId,
            titular_id: clientId,
            agency_booking_id: 1,
            clientStatus: "Pendiente",
            operatorStatus: "Pendiente",
            status: "ABIERTO",
            details: "Reserva histórica QA",
            invoice_type: "B",
            pax_count: 1,
            departure_date: day(20),
            return_date: day(25),
          },
        });
        const historicalService = await db.service.create({
          data: {
            id_agency: agencyId,
            agency_service_id: 1,
            booking_id: booking.id_booking,
            id_operator: operatorId,
            type: "ALOJAMIENTO",
            description: "Servicio reserva histórica QA",
            sale_price: 120,
            cost_price: 101,
            destination: "Norte QA",
            reference: "QA LEGADO",
            currency: "USD",
            departure_date: day(20),
            return_date: day(25),
          },
        });
        const bookingServiceId = historicalService.id_service;
        const containsBookingService = async () =>
          (await getOperator()).services.find(({ id }) => id === bookingServiceId);
        expect(await containsBookingService()).toBeUndefined();
        await db.travelGroupPassenger.update({
          where: { id_travel_group_passenger: passengerId },
          data: {
            booking_id: booking.id_booking,
            travel_group_departure_id: north,
          },
        });
        expect(await containsBookingService()).toMatchObject({
          source: "booking_service",
          bookingId: booking.id_booking,
          id: bookingServiceId,
          departureId: north,
          cost: 101,
          quantity: null,
        });
        await db.travelGroupPassenger.create({
          data: {
            id_agency: agencyId,
            agency_travel_group_passenger_id: 2,
            travel_group_id: secondGroupId,
            booking_id: booking.id_booking,
            client_id: clientId,
          },
        });
        expect(await containsBookingService()).toBeUndefined();
        expect(
          (await getOperator({ id: String(secondGroupId) })).services.some(
            ({ id }) => id === bookingServiceId,
          ),
        ).toBe(false);
      });
    });

    describe("operator payment excess in current accounts", () => {
      let groupPayments: ApiHandler;
      let groupPayment: ApiHandler;
      let creditAccount: ApiHandler;
      let creditEntries: ApiHandler;
      let operatorId: number;
      let encodeInventoryServiceId: (inventoryId: number) => number;

      beforeAll(async () => {
        ({ encodeInventoryServiceId } = await import(
          "@/lib/groups/inventoryServiceRefs"
        ));
        groupPayments = (
          await import("@/pages/api/groups/[id]/finance/operator-payments")
        ).default;
        groupPayment = (
          await import(
            "@/pages/api/groups/[id]/finance/operator-payments/[paymentId]"
          )
        ).default;
        creditAccount = (await import("@/pages/api/credit/account/[id]")).default;
        creditEntries = (await import("@/pages/api/credit/entry")).default;
      });

      beforeEach(async () => {
        const operator = await db.operator.create({
          data: {
            id_agency: agencyId,
            agency_operator_id: 1,
            name: "Operador PRUEBA LOCAL",
          },
        });
        operatorId = operator.id_operator;
      });

      async function call(
        handler: ApiHandler,
        method: string,
        body: Record<string, unknown> = {},
        query: Record<string, string> = {},
        authToken = token,
      ) {
        const req = request(method, body);
        req.query = { ...req.query, ...query };
        req.cookies = { token: authToken };
        const output = response();
        await handler(req, output.http);
        return output.res;
      }

      function allocations(
        assigned: number,
        currency = "USD",
        serviceAmount = assigned,
      ) {
        return [
          {
            service_id: encodeInventoryServiceId(inventoryId),
            amount_payment: assigned,
            payment_currency: currency,
            amount_service: serviceAmount,
            service_currency: "USD",
            fx_rate: currency === "USD" ? null : assigned / serviceAmount,
          },
        ];
      }

      function paymentBody(overrides: Record<string, unknown> = {}) {
        return {
          request_key: randomUUID(),
          category: "Operador",
          description: "Anticipo PRUEBA LOCAL",
          operator_id: operatorId,
          currency: "USD",
          amount: 150,
          paid_at: "2026-11-25",
          payment_method: "Transferencia",
          allocations: allocations(110),
          excess_action: "carry",
          excess_missing_account_action: "carry",
          ...overrides,
        };
      }

      async function account(
        currency: string,
        balance: number,
        accountNumber = 41,
      ) {
        return (
          await db.creditAccount.create({
            data: {
              agency_credit_account_id: accountNumber,
              id_agency: agencyId,
              operator_id: operatorId,
              currency,
              balance,
            },
          })
        ).id_credit_account;
      }

      async function storedPayments() {
        return db.travelGroupOperatorPayment.findMany({
          where: { id_agency: agencyId, travel_group_id: groupId },
          orderBy: { id_travel_group_operator_payment: "asc" },
        });
      }

      async function post(body: Record<string, unknown>) {
        const result = await call(groupPayments, "POST", body);
        expect(result.statusCode, JSON.stringify(result.body)).toBe(201);
        expect(result.body).toMatchObject({ id_investment: expect.any(Number) });
        return (result.body as { id_investment: number }).id_investment;
      }

      async function edit(
        paymentId: number,
        method: "GET" | "PATCH" | "PUT" | "DELETE",
        body: Record<string, unknown> = {},
        query: Record<string, string> = {},
        authToken = token,
      ) {
        return call(
          groupPayment,
          method,
          body,
          { paymentId: String(paymentId), ...query },
          authToken,
        );
      }

      async function expectAccount(
        accountId: number,
        balance: number,
        movements: Array<{
          amount: number;
          doc_type: string;
          investment_id: number | null;
        }>,
      ) {
        const result = await call(
          creditAccount,
          "GET",
          {},
          { id: String(accountId) },
        );
        expect(result.statusCode, JSON.stringify(result.body)).toBe(200);
        const detail = result.body as {
          balance: Prisma.Decimal;
          recentEntries: Array<{
            amount: Prisma.Decimal;
            doc_type: string;
            investment_id: number | null;
            travel_group_operator_payment_id: number | null;
            currency: string;
            created_by: number;
          }>;
        };
        expect(Number(detail.balance)).toBe(balance);
        expect(
          detail.recentEntries.map(({ amount, doc_type, investment_id }) => ({
            amount: Number(amount),
            doc_type,
            investment_id,
          })),
        ).toEqual(expect.arrayContaining(movements));
        expect(detail.recentEntries).toHaveLength(movements.length);
        return detail;
      }

      function excess(amount: number) {
        return { amount, doc_type: "investment", investment_id: null };
      }

      it("posts carry from a nonzero account, reconciles PATCH and PUT retries, and reverses only the group payment with a colliding ordinary ID", async () => {
        const usd = await account("USD", 160.5);
        const paymentId = await post(paymentBody());
        const ordinary = await db.investment.create({
          data: {
            id_investment: paymentId,
            id_agency: agencyId,
            agency_investment_id: 8300,
            operator_id: operatorId,
            category: "Operador",
            description: "Pago habitual PRUEBA LOCAL",
            currency: "USD",
            amount: 9.5,
            created_by: userId,
          },
        });
        const ordinaryEntry = await db.$transaction(async (tx) => {
          await tx.creditAccount.update({
            where: { id_credit_account: usd },
            data: { balance: { decrement: 9.5 } },
          });
          return tx.creditEntry.create({
            data: {
              id_agency: agencyId,
              agency_credit_entry_id: 8300,
              account_id: usd,
              currency: "USD",
              amount: 9.5,
              doc_type: "investment",
              investment_id: paymentId,
              concept: "Movimiento habitual PRUEBA LOCAL",
              created_by: userId,
            },
          });
        });
        const ordinaryMovement = { ...excess(9.5), investment_id: paymentId };
        const accountDetail = await expectAccount(usd, 111, [
          ordinaryMovement,
          excess(40),
        ]);
        expect(accountDetail.recentEntries).toContainEqual(
          expect.objectContaining({
            travel_group_operator_payment_id: paymentId,
            currency: "USD",
            created_by: userId,
          }),
        );
        const listed = await call(groupPayments, "GET");
        expect(listed.statusCode).toBe(200);
        expect(listed.body).toMatchObject({
          items: [expect.objectContaining({ id_investment: paymentId })],
        });

        for (let retry = 0; retry < 2; retry++) {
          const patched = await edit(paymentId, "PATCH", { amount: 170.25 });
          expect(patched.statusCode, JSON.stringify(patched.body)).toBe(200);
          await expectAccount(usd, 90.75, [excess(60.25), ordinaryMovement]);
        }
        for (let retry = 0; retry < 2; retry++) {
          const applied = await edit(paymentId, "PUT", {
            allocations: allocations(140),
            excess_action: "credit_entry",
          });
          expect(applied.statusCode, JSON.stringify(applied.body)).toBe(200);
          await expectAccount(usd, 120.75, [excess(30.25), ordinaryMovement]);
        }
        const detail = await edit(paymentId, "GET");
        expect(detail.statusCode).toBe(200);
        expect(detail.body).toMatchObject({
          item: {
            amount: 170.25,
            allocations: [expect.objectContaining({ amount_payment: 140 })],
            excess_action: "credit_entry",
          },
        });

        const filtered = await call(
          creditEntries,
          "GET",
          {},
          { investment_id: String(paymentId) },
        );
        expect(filtered.statusCode).toBe(200);
        expect(filtered.body).toMatchObject({
          items: [expect.objectContaining({ id_entry: ordinaryEntry.id_entry })],
        });
        expect((await edit(paymentId, "DELETE")).statusCode).toBe(204);
        expect((await edit(paymentId, "GET")).statusCode).toBe(404);
        expect(await storedPayments()).toEqual([]);
        await expectAccount(usd, 151, [ordinaryMovement]);
        await edit(paymentId, "DELETE");
        await expectAccount(usd, 151, [ordinaryMovement]);
        expect(
          await db.creditEntry.findUnique({
            where: { id_entry: ordinaryEntry.id_entry },
          }),
        ).toEqual(ordinaryEntry);
        expect(
          await db.investment.findUnique({ where: { id_investment: paymentId } }),
        ).toEqual(ordinary);
      });

      it("uses net payment currency after charges and transfers the excess only when the new account can accept it", async () => {
        const usd = await account("USD", 62.5);
        const ars = await account("ARS", 55000, 42);
        const paymentId = await post(
          paymentBody({
            payments: [
              {
                amount: 100,
                payment_method: "Transferencia",
                payment_currency: "USD",
                fee_mode: "PERCENT",
                fee_value: 6.75,
              },
              {
                amount: 80,
                payment_method: "Efectivo",
                payment_currency: "USD",
                fee_mode: "FIXED",
                fee_value: 3.25,
              },
            ],
          }),
        );
        await expectAccount(usd, 2.5, [excess(60)]);
        await expectAccount(ars, 55000, []);
        const initial = await storedPayments();

        const invalidPut = await edit(paymentId, "PUT", {
          allocations: allocations(170.02),
        });
        expect(invalidPut.statusCode, JSON.stringify(invalidPut.body)).toBe(400);
        const other = await db.operator.create({
          data: {
            id_agency: agencyId,
            agency_operator_id: 2,
            name: "Proveedor sin cuenta PRUEBA",
          },
        });
        const invalidMove = await edit(paymentId, "PATCH", {
          operator_id: other.id_operator,
          excess_action: "credit_entry",
          excess_missing_account_action: "block",
        });
        expect(
          invalidMove.statusCode,
          JSON.stringify(invalidMove.body),
        ).toBeGreaterThanOrEqual(400);
        expect(invalidMove.statusCode).toBeLessThan(500);
        expect(await storedPayments()).toEqual(initial);
        await expectAccount(usd, 2.5, [excess(60)]);
        await expectAccount(ars, 55000, []);

        const moved = await edit(paymentId, "PATCH", {
          currency: "ARS",
          payments: [
            {
              amount: 180000,
              payment_method: "Transferencia",
              payment_currency: "ARS",
              fee_amount: 1250,
            },
          ],
          allocations: allocations(156750, "ARS", 110),
          base_amount: 125,
          base_currency: "USD",
          counter_amount: 180000,
          counter_currency: "ARS",
        });
        expect(moved.statusCode, JSON.stringify(moved.body)).toBe(200);
        await expectAccount(usd, 62.5, []);
        const movedAccount = await expectAccount(ars, 33000, [excess(22000)]);
        expect(movedAccount.recentEntries[0]).toMatchObject({
          currency: "ARS",
          created_by: userId,
        });

        const fullyAssigned = await edit(paymentId, "PUT", {
          allocations: allocations(178750, "ARS", 125),
        });
        expect(fullyAssigned.statusCode, JSON.stringify(fullyAssigned.body)).toBe(
          200,
        );
        await expectAccount(ars, 55000, []);
        expect((await edit(paymentId, "DELETE")).statusCode).toBe(204);
        await expectAccount(usd, 62.5, []);
        await expectAccount(ars, 55000, []);
      });

      it("blocks, creates, or keeps pending when the operator lacks an account in the payment currency", async () => {
        const ars = await account("ARS", 9000);
        const blockedBody = paymentBody({
          excess_action: "credit_entry",
          excess_missing_account_action: "block",
        });
        const blocked = await call(groupPayments, "POST", blockedBody);
        expect(
          blocked.statusCode,
          JSON.stringify(blocked.body),
        ).toBeGreaterThanOrEqual(400);
        expect(blocked.statusCode).toBeLessThan(500);
        expect(await storedPayments()).toEqual([]);
        expect(
          await db.creditAccount.count({ where: { id_agency: agencyId } }),
        ).toBe(1);

        const pendingId = await post(
          paymentBody({ description: "Excedente pendiente PRUEBA" }),
        );
        expect((await edit(pendingId, "GET")).body).toMatchObject({
          item: { excess: { status: "pending", amount: 40, currency: "USD" } },
        });
        expect(
          await db.creditEntry.count({ where: { id_agency: agencyId } }),
        ).toBe(0);
        expect(
          await db.creditAccount.count({ where: { id_agency: agencyId } }),
        ).toBe(1);
        await expectAccount(ars, 9000, []);

        const create = await edit(pendingId, "PUT", {
          excess_action: "credit_entry",
          excess_missing_account_action: "create",
        });
        expect(create.statusCode, JSON.stringify(create.body)).toBe(200);
        const created = await db.creditAccount.findFirstOrThrow({
          where: {
            id_agency: agencyId,
            operator_id: operatorId,
            client_id: null,
            currency: "USD",
          },
        });
        expect(created.enabled).toBe(true);
        await expectAccount(created.id_credit_account, -40, [excess(40)]);
        await expectAccount(ars, 9000, []);
        expect((await edit(pendingId, "DELETE")).statusCode).toBe(204);
        await expectAccount(created.id_credit_account, 0, []);
      });

      it("keeps pending amounts out of disabled accounts, credits them once enabled, and allows reversal after disabling again", async () => {
        const usd = await account("USD", 80);
        const setEnabled = (enabled: boolean) =>
          call(creditAccount, "PUT", { enabled }, { id: String(usd) });
        expect((await setEnabled(false)).statusCode).toBe(200);
        const paymentId = await post(paymentBody());
        await expectAccount(usd, 80, []);
        expect((await edit(paymentId, "GET")).body).toMatchObject({
          item: { excess: { status: "pending", amount: 40, currency: "USD" } },
        });
        expect((await setEnabled(true)).statusCode).toBe(200);
        const apply = {
          allocations: allocations(110),
          excess_action: "carry",
          excess_missing_account_action: "carry",
          reconcile_excess: true,
        };
        expect((await edit(paymentId, "PUT", apply)).statusCode).toBe(200);
        await expectAccount(usd, 40, [excess(40)]);

        expect((await setEnabled(false)).statusCode).toBe(200);
        const before = await storedPayments();
        const increase = await edit(paymentId, "PATCH", {
          amount: 170,
          excess_action: "credit_entry",
          excess_missing_account_action: "block",
        });
        expect(
          increase.statusCode,
          JSON.stringify(increase.body),
        ).toBeGreaterThanOrEqual(400);
        expect(increase.statusCode).toBeLessThan(500);
        expect(await storedPayments()).toEqual(before);
        await expectAccount(usd, 40, [excess(40)]);
        expect((await edit(paymentId, "DELETE")).statusCode).toBe(204);
        await expectAccount(usd, 80, []);
      });

      it("rolls back the payment and account if PostgreSQL rejects the balance update, then allows the same POST to be retried", async () => {
        const atLimit = "-9999999999999999.99";
        const usd = await account("USD", 0);
        const opening = await db.creditAccount.update({
          where: { id_credit_account: usd },
          data: { balance: new Prisma.Decimal(atLimit) },
        });
        const body = paymentBody();
        const failed = await call(groupPayments, "POST", body);
        expect(
          failed.statusCode,
          JSON.stringify(failed.body),
        ).toBeGreaterThanOrEqual(400);
        expect(await storedPayments()).toEqual([]);
        expect(
          await db.creditEntry.count({ where: { id_agency: agencyId } }),
        ).toBe(0);
        expect(
          await db.creditAccount.findUniqueOrThrow({
            where: { id_credit_account: usd },
          }),
        ).toEqual(opening);
        await db.creditAccount.update({
          where: { id_credit_account: usd },
          data: { balance: 75 },
        });
        await post(body);
        await expectAccount(usd, 35, [excess(40)]);
      });

      it("applies two simultaneous payments once each and recovers a simultaneous and later POST retry without changing the shared balance", async () => {
        const usd = await account("USD", 125);
        const first = paymentBody({ description: "Primer anticipo PRUEBA" });
        const second = paymentBody({
          description: "Segundo anticipo PRUEBA",
          amount: 132.5,
        });
        const receipts = await Promise.all([
          call(groupPayments, "POST", first),
          call(groupPayments, "POST", second),
          call(groupPayments, "POST", first),
        ]);
        expect(receipts.map((res) => res.statusCode).sort()).toEqual([
          200, 201, 201,
        ]);
        expect(receipts[0].body).toEqual(receipts[2].body);
        const later = await call(groupPayments, "POST", first);
        expect(later.statusCode, JSON.stringify(later.body)).toBe(200);
        expect(later.body).toEqual(receipts[0].body);
        const payments = await storedPayments();
        expect(payments.map(({ description }) => description).sort()).toEqual([
          "Primer anticipo PRUEBA",
          "Segundo anticipo PRUEBA",
        ]);
        await expectAccount(usd, 62.5, [excess(40), excess(22.5)]);

        const changedReplay = await call(groupPayments, "POST", {
          ...first,
          amount: 199,
        });
        expect(changedReplay.statusCode, JSON.stringify(changedReplay.body)).toBe(
          409,
        );
        expect(await storedPayments()).toEqual(payments);
        const firstId = payments.find(
          ({ description }) => description === first.description,
        )!.id_travel_group_operator_payment;
        expect((await edit(firstId, "DELETE")).statusCode).toBe(204);
        const reversedReplay = await call(groupPayments, "POST", first);
        expect(reversedReplay.statusCode).toBe(409);
        expect(await storedPayments()).toHaveLength(1);
        await expectAccount(usd, 102.5, [excess(22.5)]);
      });

      it("does not post or unwind a historical payment without a ledger movement during a descriptive edit or deletion", async () => {
        const usd = await account("USD", 34.75);
        const historical = await db.travelGroupOperatorPayment.create({
          data: {
            id_agency: agencyId,
            travel_group_id: groupId,
            operator_id: operatorId,
            category: "Operador",
            description: "Pago anterior PRUEBA",
            amount: 150,
            currency: "USD",
            service_refs: [encodeInventoryServiceId(inventoryId)],
            payload: {
              source: "groups-finance",
              allocations: allocations(110),
              excess_action: "carry",
            },
          },
        });
        const paymentId = historical.id_travel_group_operator_payment;
        expect(
          (
            await edit(paymentId, "PATCH", {
              description: "Pago anterior renombrado PRUEBA",
            })
          ).statusCode,
        ).toBe(200);
        await expectAccount(usd, 34.75, []);
        const [saved] = await storedPayments();
        expect(saved.payload).toEqual(historical.payload);
        expect(saved.amount).toEqual(historical.amount);
        const formEdit = await edit(paymentId, "PATCH", {
          description: "Pago anterior editado desde formulario PRUEBA",
          amount: 150,
          currency: "USD",
          operator_id: operatorId,
          allocations: allocations(110),
          excess_action: "carry",
          excess_missing_account_action: "carry",
        });
        expect(formEdit.statusCode, JSON.stringify(formEdit.body)).toBe(200);
        expect((await edit(paymentId, "GET")).body).toMatchObject({
          item: { excess: { status: "historical", amount: 40, currency: "USD" } },
        });
        await expectAccount(usd, 34.75, []);
        expect((await edit(paymentId, "DELETE")).statusCode).toBe(204);
        await expectAccount(usd, 34.75, []);
      });

      it("requires current-account access and rejects attempts to associate or mutate payments outside their ownership", async () => {
        const usd = await account("USD", 85);
        const paymentId = await post(paymentBody());
        const user = await db.user.create({
          data: {
            id_agency: agencyId,
            agency_user_id: 2,
            first_name: "Ventas",
            last_name: "PRUEBA",
            email: `operator-sales-${randomUUID()}@example.invalid`,
            password: "NOT-A-LOGIN-CREDENTIAL",
            role: "vendedor",
          },
        });
        await db.financeConfig.create({
          data: {
            id_agency: agencyId,
            agency_finance_config_id: 1,
            default_currency_code: "USD",
            section_access_rules: [
              { id_user: user.id_user, sections: ["operator_payments"] },
            ],
          },
        });
        const limitedToken = await new SignJWT({
          id_user: user.id_user,
          id_agency: agencyId,
          role: "vendedor",
        })
          .setProtectedHeader({ alg: "HS256" })
          .setExpirationTime("5m")
          .sign(new TextEncoder().encode(secret));
        const before = await storedPayments();
        const paymentView = await edit(paymentId, "GET", {}, {}, limitedToken);
        expect(paymentView.statusCode, JSON.stringify(paymentView.body)).toBe(
          200,
        );
        const attempts = [
          await call(groupPayments, "POST", paymentBody(), {}, limitedToken),
          await edit(
            paymentId,
            "PUT",
            { allocations: allocations(120) },
            {},
            limitedToken,
          ),
          await edit(paymentId, "PATCH", { amount: 180 }, {}, limitedToken),
          await edit(paymentId, "DELETE", {}, {}, limitedToken),
          await call(creditAccount, "GET", {}, { id: String(usd) }, limitedToken),
        ];
        for (const denied of attempts)
          expect(denied.statusCode, JSON.stringify(denied.body)).toBe(403);

        const sibling = await db.travelGroup.create({
          data: {
            id_agency: agencyId,
            id_user: userId,
            agency_travel_group_id: 2,
            name: "Otra grupal PRUEBA LOCAL",
            type: "AGENCIA",
          },
        });
        const wrongGroup = { id: String(sibling.id_travel_group) };
        expect(
          (await edit(paymentId, "PATCH", { amount: 180 }, wrongGroup))
            .statusCode,
        ).toBe(404);
        expect((await edit(paymentId, "DELETE", {}, wrongGroup)).statusCode).toBe(
          404,
        );

        const foreign = await db.agency.create({
          data: {
            name: "TEST GROUPS foreign operator",
            legal_name: "TEST LOCAL ONLY",
            tax_id: `LOCAL-${randomUUID().slice(0, 8)}`,
            email: `operator-foreign-${randomUUID()}@example.invalid`,
          },
        });
        try {
          const foreignOperator = await db.operator.create({
            data: {
              id_agency: foreign.id_agency,
              agency_operator_id: 1,
              name: "Operador de otra agencia PRUEBA",
            },
          });
          const foreignAccount = await db.creditAccount.create({
            data: {
              id_agency: foreign.id_agency,
              agency_credit_account_id: 1,
              currency: "USD",
              operator_id: foreignOperator.id_operator,
              balance: 999,
            },
          });
          const foreignBody = paymentBody({
            operator_id: foreignOperator.id_operator,
            excess_missing_account_action: "create",
          });
          for (const denied of [
            await call(groupPayments, "POST", foreignBody),
            await edit(paymentId, "PATCH", {
              operator_id: foreignOperator.id_operator,
            }),
          ]) {
            expect(
              denied.statusCode,
              JSON.stringify(denied.body),
            ).toBeGreaterThanOrEqual(400);
            expect(denied.statusCode).toBeLessThan(500);
          }
          const foreignRead = await call(
            creditAccount,
            "GET",
            {},
            { id: String(foreignAccount.id_credit_account) },
          );
          expect([403, 404]).toContain(foreignRead.statusCode);
          const foreignAfter = await db.creditAccount.findUniqueOrThrow({
            where: { id_credit_account: foreignAccount.id_credit_account },
          });
          expect(foreignAfter).toEqual(foreignAccount);
          expect(
            await db.creditEntry.count({
              where: { id_agency: foreign.id_agency },
            }),
          ).toBe(0);
          expect(await storedPayments()).toEqual(before);
          await expectAccount(usd, 45, [excess(40)]);
        } finally {
          await db.agency.delete({ where: { id_agency: foreign.id_agency } });
        }
      });
    });

    it("applies the operator-payment migration without modifying historical payment, movement or balance values", async () => {
      const schema = `group_operator_excess_${randomUUID().replaceAll("-", "")}`;
      const sql = readFileSync(
        new URL(
          "../prisma/migrations/20261126200000_group_operator_payment_excess/migration.sql",
          import.meta.url,
        ),
        "utf8",
      );
      const rollback = new Error(
        "roll back the operator excess migration fixture",
      );
      await expect(
        db.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
          await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
          await tx.$executeRaw`CREATE TABLE "Agency" ("id_agency" INTEGER PRIMARY KEY)`;
          await tx.$executeRaw`CREATE TABLE "TravelGroupOperatorPayment" (
            "id_travel_group_operator_payment" INTEGER PRIMARY KEY, "id_agency" INTEGER,
            "amount" DECIMAL(18,2), "payload" JSONB
          )`;
          await tx.$executeRaw`CREATE TABLE "CreditAccount" (
            "id_credit_account" INTEGER PRIMARY KEY, "balance" DECIMAL(18,2)
          )`;
          await tx.$executeRaw`CREATE TABLE "CreditEntry" (
            "id_entry" INTEGER PRIMARY KEY, "id_agency" INTEGER,
            "account_id" INTEGER REFERENCES "CreditAccount"("id_credit_account"),
            "receipt_id" INTEGER, "travel_group_receipt_id" INTEGER, "booking_id" INTEGER,
            "investment_id" INTEGER, "operator_due_id" INTEGER, "doc_type" TEXT, "amount" DECIMAL(18,2)
          )`;
          await tx.$executeRaw`INSERT INTO "Agency" VALUES (1)`;
          await tx.$executeRaw`INSERT INTO "TravelGroupOperatorPayment" VALUES (15, 1, 150.00, '{"excess_action":"carry"}')`;
          await tx.$executeRaw`INSERT INTO "CreditAccount" VALUES (3, 137.50)`;
          await tx.$executeRaw`INSERT INTO "CreditEntry" VALUES (7, 1, 3, NULL, NULL, NULL, 15, NULL, 'investment', 12.50)`;
          for (const statement of sql
            .split(";")
            .map((value) => value.trim())
            .filter(Boolean)) {
            await tx.$executeRawUnsafe(statement);
          }
          expect(
            await tx.$queryRaw`SELECT "amount"::TEXT, "payload", "excess_managed" FROM "TravelGroupOperatorPayment"`,
          ).toEqual([
            {
              amount: "150.00",
              payload: { excess_action: "carry" },
              excess_managed: false,
            },
          ]);
          expect(
            await tx.$queryRaw`SELECT "investment_id", "travel_group_operator_payment_id", "amount"::TEXT FROM "CreditEntry"`,
          ).toEqual([
            {
              investment_id: 15,
              travel_group_operator_payment_id: null,
              amount: "12.50",
            },
          ]);
          expect(
            await tx.$queryRaw`SELECT "balance"::TEXT FROM "CreditAccount"`,
          ).toEqual([{ balance: "137.50" }]);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    });

    it("adds group credit identities without updating any existing receipt, entry or balance", async () => {
      const schema = `group_credit_migration_${randomUUID().replaceAll("-", "")}`;
      const sql = readFileSync(new URL(
        "../prisma/migrations/20261126190000_group_receipt_operator_credit/migration.sql", import.meta.url,
      ), "utf8");
      const rollback = new Error("roll back the group credit migration fixture");
      await expect(db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
        await tx.$executeRaw`CREATE TABLE "Agency" ("id_agency" INTEGER PRIMARY KEY)`;
        await tx.$executeRaw`CREATE TABLE "TravelGroupReceipt" ("id_travel_group_receipt" INTEGER PRIMARY KEY, "concept" TEXT)`;
        await tx.$executeRaw`CREATE TABLE "Receipt" ("id_receipt" INTEGER PRIMARY KEY, "concept" TEXT)`;
        await tx.$executeRaw`CREATE TABLE "CreditAccount" ("id_credit_account" INTEGER PRIMARY KEY, "balance" DECIMAL(18,2))`;
        await tx.$executeRaw`CREATE TABLE "CreditEntry" (
          "id_entry" INTEGER PRIMARY KEY, "account_id" INTEGER REFERENCES "CreditAccount"("id_credit_account"),
          "receipt_id" INTEGER REFERENCES "Receipt"("id_receipt"), "booking_id" INTEGER,
          "investment_id" INTEGER, "operator_due_id" INTEGER, "doc_type" TEXT, "amount" DECIMAL(18,2)
        )`;
        await tx.$executeRaw`INSERT INTO "TravelGroupReceipt" VALUES (42, 'Grupal histórico')`;
        await tx.$executeRaw`INSERT INTO "Receipt" VALUES (42, 'Habitual histórico')`;
        await tx.$executeRaw`INSERT INTO "CreditAccount" VALUES (3, 195.00)`;
        await tx.$executeRaw`INSERT INTO "CreditEntry" VALUES (7, 3, 42, 42, NULL, NULL, 'receipt', 45.00)`;
        for (const statement of sql.split(";").map((value) => value.trim()).filter(Boolean)) {
          await tx.$executeRawUnsafe(statement);
        }
        expect(await tx.$queryRaw`SELECT "receipt_id", "booking_id", "travel_group_receipt_id", "amount"::TEXT AS amount FROM "CreditEntry"`).toEqual([
          { receipt_id: 42, booking_id: 42, travel_group_receipt_id: null, amount: "45.00" },
        ]);
        expect(await tx.$queryRaw`SELECT "balance"::TEXT AS balance FROM "CreditAccount"`).toEqual([{ balance: "195.00" }]);
        expect(await tx.$queryRaw`SELECT "concept" FROM "TravelGroupReceipt"`).toEqual([{ concept: "Grupal histórico" }]);
        expect(await tx.$queryRaw`SELECT "concept" FROM "Receipt"`).toEqual([{ concept: "Habitual histórico" }]);
        throw rollback;
      })).rejects.toBe(rollback);
    });

    it("migrates prior operator-credit attempt references without changing their hashes or live receipts", async () => {
      const schema = `group_collection_${randomUUID().replaceAll("-", "")}`;
      const sql = readFileSync(
        new URL(
          "../prisma/migrations/20261126210000_group_collection_attempts/migration.sql",
          import.meta.url,
        ),
        "utf8",
      );
      const rollback = new Error("roll back prior collection fixture");
      await expect(
        db.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
          await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
          await tx.$executeRaw`CREATE TABLE "TravelGroupReceipt" ("id_travel_group_receipt" INTEGER PRIMARY KEY, "amount" INTEGER)`;
          await tx.$executeRaw`CREATE TABLE "TravelGroupReceiptCreditRequest" (
          "request_key" TEXT PRIMARY KEY, "request_hash" TEXT, "travel_group_id" INTEGER,
          "receipt_id" INTEGER REFERENCES "TravelGroupReceipt"("id_travel_group_receipt") ON DELETE SET NULL
        )`;
          await tx.$executeRaw`INSERT INTO "TravelGroupReceipt" VALUES (17, 25)`;
          await tx.$executeRaw`INSERT INTO "TravelGroupReceiptCreditRequest" VALUES ('kept', 'prior-hash', 5, 17), ('reversed', 'another-hash', 5, NULL)`;
          for (const statement of sql
            .split(";")
            .map((part) => part.trim())
            .filter(Boolean)) {
            await tx.$executeRawUnsafe(statement);
          }
          expect(
            await tx.$queryRaw`SELECT "request_key", "request_hash", "travel_group_id", "receipt_id", "receipt_ids", "requires_operator_credit", "operation", "result" FROM "TravelGroupReceiptCreditRequest" ORDER BY "request_key"`,
          ).toEqual([
            {
              request_key: "kept",
              request_hash: "prior-hash",
              travel_group_id: 5,
              receipt_id: 17,
              receipt_ids: [17],
              requires_operator_credit: true,
              operation: "receipt",
              result: null,
            },
            {
              request_key: "reversed",
              request_hash: "another-hash",
              travel_group_id: 5,
              receipt_id: null,
              receipt_ids: [],
              requires_operator_credit: true,
              operation: "receipt",
              result: null,
            },
          ]);
          expect(
            await tx.$queryRaw`SELECT "amount" FROM "TravelGroupReceipt"`,
          ).toEqual([{ amount: 25 }]);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    });

    it("keeps reservation rows intact when applying the additive fiscal-source migration", async () => {
      const schema = `groups_migration_${randomUUID().replaceAll("-", "")}`;
      const sql = readFileSync(
        new URL(
          "../prisma/migrations/20261102192000_group_fiscal_shared_ledger/migration.sql",
          import.meta.url,
        ),
        "utf8",
      );
      await expect(
        db.$transaction(
          async (tx) => {
            await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
            await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
            await tx.$executeRawUnsafe(
              'CREATE TABLE "TravelGroup" ("id_travel_group" INTEGER PRIMARY KEY)',
            );
            await tx.$executeRawUnsafe(
              'CREATE TABLE "TravelGroupPassenger" ("id_travel_group_passenger" INTEGER PRIMARY KEY)',
            );
            await tx.$executeRawUnsafe(
              'CREATE TABLE "Invoice" ("id_invoice" INTEGER PRIMARY KEY,"id_agency" INTEGER,"bookingId_booking" INTEGER NOT NULL,"invoice_number" TEXT,"total_amount" NUMERIC)',
            );
            await tx.$executeRawUnsafe(
              'CREATE TABLE "InvoiceItem" ("id" INTEGER PRIMARY KEY)',
            );
            await tx.$executeRawUnsafe(
              'CREATE TABLE "InvoiceIssuanceAttempt" ("booking_id" INTEGER NOT NULL)',
            );
            await tx.$executeRawUnsafe(
              "INSERT INTO \"Invoice\" VALUES (1,1,200,'PREEXISTENTE-1',123.45)",
            );
            for (const statement of sql
              .split(";")
              .map((text) => text.trim())
              .filter(Boolean))
              await tx.$executeRawUnsafe(statement);
            const rows = await tx.$queryRaw<
              Array<{
                bookingId_booking: number;
                invoice_number: string;
                total_amount: Prisma.Decimal;
              }>
            >`SELECT "bookingId_booking","invoice_number","total_amount" FROM "Invoice"`;
            expect(rows[0]).toMatchObject({
              bookingId_booking: 200,
              invoice_number: "PREEXISTENTE-1",
            });
            expect(Number(rows[0].total_amount)).toBe(123.45);
            throw new Error("ROLLBACK_ONLY_MIGRATION_TEST");
          },
          { timeout: 20000 },
        ),
      ).rejects.toThrow("ROLLBACK_ONLY_MIGRATION_TEST");
    });
  },
);
