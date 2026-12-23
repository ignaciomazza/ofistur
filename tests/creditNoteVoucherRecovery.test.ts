import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AfipClient } from "@/services/afip/afipConfig";
import { settlePreparedCreditNote } from "@/services/afip/creditNoteService";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/services/afip/afipConfig", () => ({
  getAfipIssuanceSession: getSession,
}));

const issuer = { cuit: "20000000001", environment: "testing" } as const;
const prepared = {
  PtoVta: 4,
  CbteTipo: 8,
  CbteDesde: 19,
  CbteHasta: 19,
  Concepto: 2,
  DocTipo: 96,
  DocNro: 12345678,
  CbteFch: 20261126,
  FchServDesde: 20261001,
  FchServHasta: 20261008,
  FchVtoPago: 20261126,
  ImpTotal: 121,
  ImpNeto: 100,
  ImpTotConc: 0,
  ImpOpEx: 0,
  ImpIVA: 21,
  ImpTrib: 0,
  MonId: "DOL",
  MonCotiz: 1250.51,
  CondicionIVAReceptorId: 5,
  Iva: [{ Id: 5, BaseImp: 100, Importe: 21 }],
  CbtesAsoc: [{ Tipo: 6, PtoVta: 3, Nro: 27 }],
};

const authorized = {
  ...prepared,
  Resultado: "A",
  EmisionTipo: "CAE",
  CodAutorizacion: "99990000001234",
  FchVto: "20261206",
  CbtesAsoc: {
    CbteAsoc: { Tipo: "6", PtoVta: "3", Nro: "27", Cuit: issuer.cuit },
  },
  Iva: { AlicIva: { Id: "5", BaseImp: "100.00", Importe: "21.00" } },
};
const expectedResult = {
  authorization: { CAE: "99990000001234", CAEFchVto: "2026-12-06" },
};

const lookup = vi.fn();
const lastVoucher = vi.fn();
const submit = vi.fn();
const client = {
  ElectronicBilling: { getVoucherInfo: lookup, getLastVoucher: lastVoucher },
} as unknown as AfipClient;
const session = { issuer, client, submitCreditNote: submit };

function submission(result: "A" | "R", reproceso = "N") {
  const response =
    result === "A"
      ? { CAE: authorized.CodAutorizacion, CAEFchVto: authorized.FchVto }
      : { CAE: "", Observaciones: { Obs: { Msg: "Revisar el comprobante." } } };
  return {
    FECAESolicitarResult: {
      FeCabResp: {
        Cuit: issuer.cuit,
        CantReg: 1,
        PtoVta: 4,
        CbteTipo: 8,
        Resultado: result,
        Reproceso: reproceso,
      },
      FeDetResp: {
        FECAEDetResponse: {
          ...response,
          CbteDesde: 19,
          CbteHasta: 19,
          Resultado: result,
        },
      },
    },
  };
}

describe("prepared credit-note recovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getSession.mockResolvedValue(session);
    lastVoucher.mockResolvedValue(18);
  });

  it("consults the exact series and accepts the SOAP wrappers of the associated invoice and VAT", async () => {
    lookup.mockResolvedValue(authorized);
    await expect(
      settlePreparedCreditNote(1, issuer, prepared),
    ).resolves.toEqual(expectedResult);
    expect(lookup.mock.calls).toEqual([[19, 4, 8]]);
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([
    { CbtesAsoc: [{ Tipo: 6, PtoVta: 3, Nro: 28 }] },
    {
      CbtesAsoc: {
        CbteAsoc: { Tipo: 6, PtoVta: 3, Nro: 27, Cuit: "20000000003" },
      },
    },
    { CbtesAsoc: undefined },
    { CbteHasta: 19.1 },
    { MonCotiz: 1250.52 },
    { ImpNeto: 100.01 },
    { FchServDesde: 20261002 },
  ])(
    "keeps a conflicting consultation recoverable (%o)",
    async (difference) => {
      lookup.mockResolvedValue({ ...authorized, ...difference });
      await expect(
        settlePreparedCreditNote(1, issuer, prepared),
      ).rejects.toThrow("difiere");
      expect(submit).not.toHaveBeenCalled();
      expect(lastVoucher).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ...issuer, cuit: "20000000002" },
    { ...issuer, environment: "production" },
  ])(
    "stops before querying a different issuer identity (%o)",
    async (differentIssuer) => {
      getSession.mockResolvedValue({ ...session, issuer: differentIssuer });
      await expect(
        settlePreparedCreditNote(1, issuer, prepared),
      ).rejects.toThrow("conexión de ARCA cambió");
      expect(lookup).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it("only resends the frozen voucher if both lookups confirm absence", async () => {
    lookup.mockResolvedValue(null);
    submit.mockResolvedValue(submission("A"));
    const checkIssuer = vi.fn();
    await expect(
      settlePreparedCreditNote(1, issuer, prepared, {
        beforeResend: checkIssuer,
      }),
    ).resolves.toEqual(expectedResult);
    expect(lastVoucher.mock.calls).toEqual([[4, 8]]);
    expect(checkIssuer).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls).toEqual([[prepared]]);
  });

  it("recovers an authorized credit note after a lost response without sending twice", async () => {
    lookup.mockResolvedValueOnce(null).mockResolvedValueOnce(authorized);
    submit.mockRejectedValueOnce(new Error("socket hang up"));
    await expect(settlePreparedCreditNote(1, issuer, prepared, { initialSubmission: true }))
      .rejects.toThrow("mismo intento");
    await expect(settlePreparedCreditNote(1, issuer, prepared)).resolves.toEqual(expectedResult);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(lastVoucher).not.toHaveBeenCalled();
  });

  it("does not send if the provider lookup failed or the series has advanced", async () => {
    lookup.mockRejectedValueOnce(new Error("timeout"));
    await expect(settlePreparedCreditNote(1, issuer, prepared)).rejects.toThrow(
      "timeout",
    );
    expect(lastVoucher).not.toHaveBeenCalled();
    lookup.mockResolvedValue(null);
    lastVoucher.mockResolvedValue(19);
    await expect(settlePreparedCreditNote(1, issuer, prepared)).rejects.toThrow(
      "siga disponible",
    );
    expect(submit).not.toHaveBeenCalled();
  });

  it("treats an exact rejection as final when the reserved number remains unassigned", async () => {
    lookup.mockResolvedValue(null);
    submit.mockResolvedValue(submission("R"));
    await expect(
      settlePreparedCreditNote(1, issuer, prepared),
    ).resolves.toEqual({ rejected: "Revisar el comprobante." });
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(lastVoucher).toHaveBeenCalledTimes(2);
  });

  it("checks the original association before accepting a reprocessed authorization", async () => {
    lookup
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...authorized, CbtesAsoc: [] });
    submit.mockResolvedValue(submission("A", "S"));
    await expect(settlePreparedCreditNote(1, issuer, prepared)).rejects.toThrow(
      "difiere",
    );
    expect(lookup).toHaveBeenCalledTimes(2);
  });
});
