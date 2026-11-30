import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const creditNote = { create: vi.fn(), findUniqueOrThrow: vi.fn() };
  const attempts = {
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    update: vi.fn(),
  };
  return {
    creditNote,
    attempts,
    transactionClient: {
      creditNote,
      creditNoteIssuanceAttempt: attempts,
      $queryRaw: vi.fn(),
    },
    findInvoice: vi.fn(),
    transaction: vi.fn(),
    nextCounter: vi.fn(),
    settle: vi.fn(),
    logArca: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({
  default: {
    invoice: { findFirst: mocks.findInvoice },
    creditNote: mocks.creditNote,
    creditNoteIssuanceAttempt: mocks.attempts,
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/publicIds", () => ({
  encodePublicId: () => "nota-publica-simulada",
}));
vi.mock("@/services/afip/afipConfig", () => ({
  getAfipIssuanceSession: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/lib/agencyCounters", () => ({
  getNextAgencyCounter: mocks.nextCounter,
}));
vi.mock("@/services/arca/logger", () => ({ logArca: mocks.logArca }));
vi.mock("@/services/afip/creditNoteService", async (original) => ({
  ...(await original<typeof import("@/services/afip/creditNoteService")>()),
  settlePreparedCreditNote: mocks.settle,
  creditNoteQr: vi.fn().mockResolvedValue("data:image/png;base64,qr"),
}));

import { createCreditNote } from "@/services/creditNotes";

const data = { invoiceId: 55, tipoNota: 8 } as const;
const scope = { agencyId: 136 };
const attempt = {
  id: 1,
  status: "PROCESSING",
  id_agency: scope.agencyId,
  invoice_id: data.invoiceId,
  issuer_cuit: "20000000001",
  issuer_environment: "testing",
  prepared_payload: {
    voucher: {
      PtoVta: 7,
      CbteTipo: 8,
      CbteDesde: 3,
      CbteFch: 20260510,
      ImpTotal: 1500,
      MonId: "PES",
      CbtesAsoc: [{ Tipo: 6, PtoVta: 4, Nro: 78 }],
    },
    recipient: "Receptor simulado",
    serviceDates: [],
    items: [],
  },
};

describe("credit note local persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findInvoice.mockResolvedValue({});
    mocks.attempts.findUnique.mockImplementation(async () => ({
      ...attempt,
      request_hash: (
        await import("@/services/invoiceIssuanceAttempts")
      ).buildInvoiceAttemptHash(data),
    }));
    mocks.attempts.findUniqueOrThrow.mockResolvedValue(attempt);
    mocks.transactionClient.$queryRaw.mockResolvedValue([{ locked: true }]);
    mocks.nextCounter.mockResolvedValue(9);
    mocks.settle.mockResolvedValue({
      authorization: { CAE: "12345678901234", CAEFchVto: "2026-05-20" },
    });
    mocks.creditNote.create.mockResolvedValue({
      id_credit_note: 100,
      items: [],
    });
    mocks.transaction.mockImplementation((callback) =>
      callback(mocks.transactionClient),
    );
  });

  it("stores the reserved voucher identity, including its effective date, and releases it atomically", async () => {
    const note = await createCreditNote(data, scope);
    expect(note.id_credit_note).toBe(100);
    expect(mocks.creditNote.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          id_agency: 136,
          pto_vta: 7,
          cbte_tipo: 8,
          credit_number: "3",
          issue_date: new Date("2026-05-10T03:00:00.000Z"),
        }),
      }),
    );
    expect(mocks.attempts.update).toHaveBeenCalledWith({
      where: { id: attempt.id },
      data: expect.objectContaining({
        status: "PERSISTED",
        credit_note_id: 100,
        active_series: null,
      }),
    });
  });

  it("leaves the reservation recoverable when an authorized note cannot be saved", async () => {
    mocks.creditNote.create.mockRejectedValueOnce(
      new Error("database unavailable"),
    );
    await expect(createCreditNote(data, scope)).rejects.toMatchObject({
      status: 409,
      code: "CREDIT_NOTE_RECOVERY_PENDING",
    });
    expect(mocks.attempts.update).not.toHaveBeenCalled();
    expect(mocks.logArca).toHaveBeenCalledWith(
      "error",
      "Credit note local persistence failed",
      expect.objectContaining({
        agencyId: 136,
        salesPoint: 7,
        voucherType: 8,
        voucherNumber: "3",
      }),
    );
    await expect(createCreditNote(data, scope)).resolves.toMatchObject({
      id_credit_note: 100,
    });
  });

  it("returns the persisted note with its original public ID before touching the provider", async () => {
    const { buildInvoiceAttemptHash } = await import(
      "@/services/invoiceIssuanceAttempts"
    );
    mocks.attempts.findUnique.mockResolvedValueOnce({
      ...attempt,
      status: "PERSISTED",
      request_hash: buildInvoiceAttemptHash(data),
      credit_note_id: 100,
    });
    const saved = { id_credit_note: 100, public_id: "original", items: [] };
    mocks.creditNote.findUniqueOrThrow.mockResolvedValueOnce(saved);

    await expect(
      createCreditNote(
        { ...data, idempotencyKey: "original-request-key" },
        scope,
      ),
    ).resolves.toBe(saved);
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
