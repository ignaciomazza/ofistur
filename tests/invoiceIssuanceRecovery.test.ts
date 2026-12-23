import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextApiRequest } from "next";
import type { InvoiceIssuanceAttempt, Prisma } from "@prisma/client";

const mocked = vi.hoisted(() => {
  const db = {
    booking: { findUnique: vi.fn() },
    service: { findMany: vi.fn() },
    client: { findUnique: vi.fn() },
    agencyArcaConfig: { findUnique: vi.fn() },
    invoice: { findFirst: vi.fn(), create: vi.fn() },
    invoiceIssuanceAttempt: {
      findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(),
      update: vi.fn(), updateMany: vi.fn(),
    },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  return {
    db,
    getNextAgencyCounter: vi.fn(),
    getSession: vi.fn(),
    createVoucher: vi.fn(),
    recoverVoucher: vi.fn(),
    submitPrepared: vi.fn(),
    refreshIssuer: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ default: mocked.db }));
vi.mock("@/lib/agencyCounters", () => ({ getNextAgencyCounter: mocked.getNextAgencyCounter }));
vi.mock("@/services/afip/afipConfig", () => ({ getAfipIssuanceSession: mocked.getSession }));
vi.mock("@/services/arca/regimeMonitor", () => ({ refreshIssuerRegime: mocked.refreshIssuer }));
vi.mock("@/services/afip/createVoucherService", () => ({
  createVoucherService: mocked.createVoucher,
  recoverPreparedVoucherService: mocked.recoverVoucher,
  submitPreparedInvoiceVoucher: mocked.submitPrepared,
}));

import { createInvoices, type GroupInvoiceSource } from "@/services/invoices";
import { continuePreparedInvoice } from "@/services/invoiceAttemptProcessing";

const req = {} as NextApiRequest;
const issuer = { cuit: "20000000001", environment: "testing" };
const voucher = {
  PtoVta: 12, CbteTipo: 6, CbteDesde: 108, CbteHasta: 108, CbteFch: 20260910,
  DocNro: 29152071, DocTipo: 96, MonId: "DOL", MonCotiz: 1500, ImpTotal: 1000,
};
const authorization = { ...voucher, CAE: "99990000001234", CAEFchVto: "2026-09-20", Resultado: "A" };
const qrBase64 = "data:image/png;base64,fixture-only";
const service = {
  id_service: 77, sale_price: 1000, currency: "USD", description: "Servicio",
  taxableBase21: 0, commission21: 0, tax_21: 0, vatOnCommission21: 0,
  taxableBase10_5: 0, commission10_5: 0, tax_105: 0, vatOnCommission10_5: 0,
  taxableCardInterest: 0, vatOnCardInterest: 0, nonComputable: 0, exempt: 1000,
  departure_date: new Date("2026-09-01T12:00:00Z"),
  return_date: new Date("2026-09-10T12:00:00Z"),
};
const virtual = { ...service, id_service: 900000003, exempt: 0 };
const client = {
  id_client: 4936, id_agency: 52, first_name: "Pasajera", last_name: "Sintética",
  company_name: "Empresa Sintética", dni_number: "29152071", tax_id: "20000000002",
};
const group: GroupInvoiceSource = {
  agencyId: 52, groupId: 8, passengerId: 14, clientId: client.id_client,
  serviceDetails: [virtual], inventoryServiceIds: [virtual.id_service],
};
const reservation = {
  bookingId: 2230, services: [77], clientIds: [client.id_client], tipoFactura: 6,
  idempotencyKey: "reservation-invoice-request",
};
const groupRequest = {
  ...reservation, bookingId: 1, services: [virtual.id_service],
  idempotencyKey: "group-invoice-request", manualTotals: { exempt: 1000 },
};

let attempt: InvoiceIssuanceAttempt;
let invoice: Record<string, unknown> | null;

type Data = Record<string, unknown>;
type Update = { where: Data; data: Data };
type Hooks = {
  onPrepared: (data: Prisma.JsonObject) => Promise<void>;
  onSubmitting: () => Promise<void>;
};

function issue(status: {
  response?: Record<string, unknown>;
  stopAfterReserve?: boolean;
  stopAfterSend?: boolean;
} = {}) {
  return async (...args: unknown[]) => {
    const type = Number(args[1]);
    const data = { ...voucher, CbteTipo: type, DocNro: Number(args[2]), DocTipo: Number(args[3]) };
    const hooks = args[9] as Hooks;
    await hooks.onPrepared(data);
    if (status.stopAfterReserve) return { success: false, message: "Consulta interrumpida" };
    await hooks.onSubmitting();
    if (status.stopAfterSend) return { success: false, message: "Conexión interrumpida" };
    return status.response ?? {
      success: true,
      details: { ...authorization, ...data },
      qrBase64,
    };
  };
}

describe("durable invoice issuance shared by Reservas and Grupales", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    invoice = null;
    attempt = undefined as unknown as InvoiceIssuanceAttempt;
    const { db } = mocked;

    db.booking.findUnique.mockResolvedValue({ id_booking: 2230, id_agency: 52 });
    db.service.findMany.mockResolvedValue([service]);
    db.client.findUnique.mockResolvedValue(client);
    db.agencyArcaConfig.findUnique.mockResolvedValue(null);
    db.$executeRaw.mockResolvedValue(1);
    db.$transaction.mockImplementation((callback) => callback(db));
    db.invoiceIssuanceAttempt.findUnique.mockImplementation(() => attempt ?? null);
    db.invoiceIssuanceAttempt.findUniqueOrThrow.mockImplementation(({ include }) =>
      include ? { ...attempt, invoice } : attempt);
    db.invoiceIssuanceAttempt.create.mockImplementation(({ data }) => {
      attempt = {
        id_invoice_issuance_attempt: 10,
        active_series: null, alternate_request_keys: [], travel_group_passenger_id: null,
        issuer_cuit: null, issuer_environment: null, fiscal_context: null,
        authorized_payload: null, prepared_payload: null, qr_base64: null,
        error_message: null, invoice_id: null, created_at: new Date(),
        updated_at: new Date(), ...data,
      };
      return attempt;
    });
    db.invoiceIssuanceAttempt.update.mockImplementation(({ data }) => {
      attempt = { ...attempt, ...data };
      return attempt;
    });
    db.invoiceIssuanceAttempt.updateMany.mockImplementation(({ where, data }: Update) => {
      if (where.updated_at instanceof Date && +where.updated_at !== +attempt.updated_at) return { count: 0 };
      if (typeof where.status === "string" && where.status !== attempt.status) return { count: 0 };
      const value = (where.status as { in?: string[] } | undefined)?.in;
      if (value && !value.includes(attempt.status)) return { count: 0 };
      attempt = { ...attempt, updated_at: new Date(+attempt.updated_at + 1), ...data };
      return { count: 1 };
    });
    db.invoice.findFirst.mockImplementation(() => invoice);
    db.invoice.create.mockImplementation(({ data }) => {
      invoice = { ...data, id_invoice: 900, InvoiceItem: data.InvoiceItem.createMany.data };
      return invoice;
    });
    mocked.getSession.mockResolvedValue({ issuer });
    mocked.getNextAgencyCounter.mockResolvedValue(21);
    mocked.createVoucher.mockImplementation(issue());
  });

  it.each([1, 6])("issues the group's real passenger document for type %d in the shared numbered ledger", async (tipoFactura) => {
    const result = await createInvoices(req, { ...groupRequest, tipoFactura }, group, 52);
    expect(result).toMatchObject({ success: true, attemptStatus: "PERSISTED" });
    expect(mocked.getSession).toHaveBeenCalledWith(52, { strictAgencyCredentials: true });
    expect(mocked.createVoucher.mock.calls[0].slice(1, 4))
      .toEqual(tipoFactura === 1 ? [1, "20000000002", 80] : [6, "29152071", 96]);
    expect(invoice).toMatchObject({
      bookingId_booking: null, travel_group_id: 8, travel_group_passenger_id: 14,
      client_id: client.id_client,
      recipient: tipoFactura === 1 ? "Empresa Sintética" : "Pasajera Sintética",
      invoice_number: `12-${tipoFactura}-108`,
      payloadAfip: { issuer, voucherData: { CAE: "99990000001234", PtoVta: 12, CbteTipo: tipoFactura }, qrBase64 },
      InvoiceItem: [{ serviceId: null, group_service_ref: virtual.id_service }],
    });
    expect(mocked.getNextAgencyCounter).toHaveBeenCalledWith(mocked.db, 52, "invoice");
    expect(mocked.db.booking.findUnique).not.toHaveBeenCalled();
  });

  it("retains the ordinary reservation source and makes one local invoice", async () => {
    expect(await createInvoices(req, reservation, undefined, 52)).toMatchObject({ success: true });
    expect(invoice).toMatchObject({ bookingId_booking: 2230, travel_group_passenger_id: null });
    expect(mocked.getSession).toHaveBeenCalledWith(52, { strictAgencyCredentials: false });
    expect(mocked.db.invoice.create).toHaveBeenCalledTimes(1);
  });

  it("preserves an authorized reservation checkpoint from before the issuer schema migration", async () => {
    mocked.db.$transaction.mockRejectedValueOnce(new Error("write interrupted"));
    await createInvoices(req, reservation, undefined, 52);
    attempt = {
      ...attempt,
      fiscal_context: null, active_series: null, issuer_environment: null, issuer_cuit: null,
    };

    mocked.getSession.mockClear().mockRejectedValue(new Error("disconnected"));
    expect(await createInvoices(req, reservation, undefined, 52)).toMatchObject({ success: true });
    expect(invoice).toMatchObject({ bookingId_booking: 2230, payloadAfip: { voucherData: authorization, qrBase64 } });
    expect(invoice?.payloadAfip).not.toHaveProperty("issuer");
    expect(mocked.getSession).not.toHaveBeenCalled();
    expect(mocked.createVoucher).toHaveBeenCalledTimes(1);
  });

  it("rejects a foreign reservation and passenger before learning issuer credentials", async () => {
    expect(await createInvoices(req, reservation, undefined, 98)).toMatchObject({ success: false });
    mocked.db.client.findUnique.mockResolvedValue({ ...client, id_agency: 98 });
    expect(await createInvoices(req, groupRequest, group, 52)).toMatchObject({ success: false });
    expect(mocked.getSession).not.toHaveBeenCalled();
    expect(mocked.createVoucher).not.toHaveBeenCalled();
  });

  it("fails without a printable invoice or a provider call when there are no agency credentials", async () => {
    mocked.getSession.mockRejectedValue(new Error("Faltan cert/key"));
    expect(await createInvoices(req, groupRequest, group, 52)).toMatchObject({
      success: false, attemptStatus: "FAILED", canStartAgain: true,
    });
    expect(mocked.createVoucher).not.toHaveBeenCalled();
    expect(invoice).toBeNull();
  });

  it("releases the series on a confirmed rejection without storing a fiscal voucher", async () => {
    mocked.createVoucher.mockImplementation(issue({
      response: { success: false, rejected: true, message: "ARCA rechazó la autorización." },
    }));
    expect(await createInvoices(req, groupRequest, group, 52)).toMatchObject({
      success: false, attemptStatus: "FAILED", canStartAgain: true,
    });
    expect(attempt).toMatchObject({ active_key: null, active_series: null, invoice_id: null });
    expect(invoice).toBeNull();
  });

  it("recovers a lost response by consultation and never submits another voucher", async () => {
    mocked.createVoucher.mockImplementation(issue({ stopAfterSend: true }));
    expect(await createInvoices(req, groupRequest, group, 52)).toMatchObject({
      success: false, attemptStatus: "PROCESSING", canStartAgain: false,
    });
    expect(attempt).toMatchObject({ status: "PROCESSING", issuer_cuit: issuer.cuit, issuer_environment: "testing" });
    mocked.recoverVoucher.mockResolvedValue({ status: "AUTHORIZED", details: authorization, qrBase64 });
    expect(await continuePreparedInvoice(req, attempt)).toMatchObject({ attemptStatus: "PERSISTED" });
    expect(mocked.submitPrepared).not.toHaveBeenCalled();
    expect(mocked.db.invoice.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    { source: "reservation", body: reservation, origin: undefined },
    { source: "group", body: groupRequest, origin: group },
  ])("keeps the same $source attempt through a lost CAE and a failed lookup", async ({ body, origin }) => {
    // Exercise the real preparation, submission and recovery paths together.
    const fiscal = await vi.importActual<typeof import("@/services/afip/createVoucherService")>(
      "@/services/afip/createVoucherService",
    );
    mocked.createVoucher.mockImplementation(fiscal.createVoucherService);
    mocked.recoverVoucher.mockImplementation(fiscal.recoverPreparedVoucherService);
    mocked.submitPrepared.mockImplementation(fiscal.submitPreparedInvoiceVoucher);
    const lookup = vi.fn()
      .mockResolvedValueOnce({ CbteFch: "20260909" }) // previous voucher
      .mockRejectedValueOnce(new Error("socket hang up")) // reserved number, before sending
      .mockResolvedValue(null);
    const send = vi.fn().mockRejectedValue(new Error("socket hang up"));
    mocked.getSession.mockResolvedValue({
      issuer,
      client: { ElectronicBilling: {
        getServerStatus: async () => ({ AppServer: "OK", DbServer: "OK", AuthServer: "OK" }),
        getSalesPoints: async () => [{ Nro: 12 }],
        getLastVoucher: async () => 107,
        getVoucherInfo: lookup,
      } },
      submitInvoice: send,
    });
    const submit = () => createInvoices(req, {
      ...body, invoiceDate: "2026-09-10", exchangeRate: 1500,
    }, origin, 52);
    const pending = {
      success: false, canStartAgain: false, attemptStatus: "PROCESSING",
      requestKey: body.idempotencyKey, message: expect.stringContaining("mismo intento"),
    };
    expect(await submit()).toMatchObject(pending);
    expect(attempt.status).toBe("PREPARED");
    expect(send).not.toHaveBeenCalled();
    expect(await submit()).toMatchObject(pending);
    expect(attempt.status).toBe("PROCESSING");
    expect(attempt.active_series).toBeTruthy();
    expect(attempt.prepared_payload).toEqual(send.mock.calls[0][0]);

    // Even beyond the retry window, a failed consultation cannot allow a resend.
    attempt = { ...attempt, updated_at: new Date(Date.now() - 120_000) };
    lookup.mockRejectedValueOnce(new Error("timeout of 30000ms exceeded"));
    expect(await submit()).toMatchObject(pending);
    expect(invoice).toBeNull();
    lookup.mockResolvedValue({
      ...send.mock.calls[0][0], Resultado: "A",
      CodAutorizacion: authorization.CAE, FchVto: "20260920",
    });
    expect(await submit()).toMatchObject({ complete: true, attemptStatus: "PERSISTED" });
    expect(await submit()).toMatchObject({ complete: true, attemptStatus: "PERSISTED" });
    expect(invoice).toMatchObject({ payloadAfip: { voucherData: { CAE: authorization.CAE, CbteDesde: 108 } } });
    expect(send).toHaveBeenCalledTimes(1);
    expect(mocked.db.invoice.create).toHaveBeenCalledTimes(1);
  });

  it("recovers an unsent reservation through the initial preflight, never by adopting its number", async () => {
    mocked.createVoucher.mockImplementation(issue({ stopAfterReserve: true }));
    expect(await createInvoices(req, groupRequest, group, 52)).toMatchObject({ success: false });
    expect(attempt.status).toBe("PREPARED");
    mocked.submitPrepared.mockResolvedValue({
      success: false, occupiedBeforeSubmission: true, message: "Numeración ocupada",
    });
    expect(await continuePreparedInvoice(req, attempt)).toMatchObject({ attemptStatus: "FAILED", canStartAgain: true });
    expect(mocked.submitPrepared).toHaveBeenCalledWith(req, { issuer }, voucher, true, expect.any(Function));
    expect(mocked.recoverVoucher).not.toHaveBeenCalled();
    expect(invoice).toBeNull();
  });

  it("persists a checkpointed CAE after a local write failure even with a disconnected issuer", async () => {
    mocked.db.$transaction.mockRejectedValueOnce(new Error("write interrupted"));
    expect(await createInvoices(req, groupRequest, group, 52)).toMatchObject({
      success: false, attemptStatus: "AUTHORIZED", canStartAgain: false,
    });
    mocked.getSession.mockRejectedValue(new Error("disconnected"));
    expect(await continuePreparedInvoice(req, attempt)).toMatchObject({ attemptStatus: "PERSISTED" });
    expect(await continuePreparedInvoice(req, attempt)).toMatchObject({ attemptStatus: "PERSISTED" });
    expect(mocked.getSession).toHaveBeenCalledTimes(1);
    expect(mocked.db.invoice.create).toHaveBeenCalledTimes(1);
  });

  it("refuses a matching voucher number from another source and a corrupt persisted link", async () => {
    invoice = {
      id_invoice: 110, id_agency: 52, bookingId_booking: 2230, travel_group_id: null,
      travel_group_passenger_id: null, client_id: client.id_client, payloadAfip: { voucherData: authorization },
    };
    expect(await createInvoices(req, groupRequest, group, 52)).toMatchObject({
      success: false, attemptStatus: "REVIEW_REQUIRED", canStartAgain: false,
    });
    expect(mocked.db.invoice.create).not.toHaveBeenCalled();
    expect(await continuePreparedInvoice(req, { ...attempt, status: "PERSISTED", invoice_id: 110 }))
      .toEqual(expect.objectContaining({ attemptStatus: "REVIEW_REQUIRED" }));
  });

  it("does not retry a pending operation with a different issuer environment", async () => {
    mocked.createVoucher.mockImplementation(issue({ stopAfterSend: true }));
    await createInvoices(req, groupRequest, group, 52);
    mocked.getSession.mockResolvedValue({ issuer: { ...issuer, environment: "production" } });
    expect(await continuePreparedInvoice(req, attempt)).toMatchObject({ attemptStatus: "PROCESSING", canStartAgain: false });
    expect(mocked.recoverVoucher).not.toHaveBeenCalled();
    expect(mocked.submitPrepared).not.toHaveBeenCalled();
  });
});
