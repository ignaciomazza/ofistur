import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextApiRequest } from "next";
import { calculateInventoryTax } from "@/lib/groups/inventoryInvoiceTax";

const mocks = vi.hoisted(() => {
  const afipClient = {
    ElectronicBilling: {
      getServerStatus: vi.fn(),
      getLastVoucher: vi.fn(),
      getVoucherInfo: vi.fn(),
      createVoucher: vi.fn(),
      executeRequest: vi.fn(),
    },
  };

  return {
    afipClient,
    getAfipFromRequest: vi.fn(),
    getAgencyCUITFromRequest: vi.fn(),
    getAgencyIdFromRequest: vi.fn(),
    resolveSalesPoint: vi.fn(),
    agencyArcaConfigFindUnique: vi.fn(),
    qrToDataUrl: vi.fn(),
  };
});

vi.mock("@/services/afip/afipConfig", () => ({
  getAfipFromRequest: mocks.getAfipFromRequest,
  getAgencyCUITFromRequest: mocks.getAgencyCUITFromRequest,
  getAgencyIdFromRequest: mocks.getAgencyIdFromRequest,
}));

vi.mock("@/services/afip/salesPoints", () => ({
  resolveSalesPoint: mocks.resolveSalesPoint,
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    agencyArcaConfig: {
      findUnique: mocks.agencyArcaConfigFindUnique,
    },
  },
}));

vi.mock("qrcode", () => ({
  default: {
    toDataURL: mocks.qrToDataUrl,
  },
}));

import {
  createVoucherService,
  recoverPreparedVoucherService,
  submitPreparedInvoiceVoucher,
} from "@/services/afip/createVoucherService";

const serviceDateFrom = new Date("2026-05-01T12:00:00Z");
const serviceDateTo = new Date("2026-05-10T12:00:00Z");
const reqStub = {} as unknown as NextApiRequest;

function baseServiceDetail(overrides: Record<string, unknown> = {}) {
  return {
    sale_price: 0,
    taxableBase21: 0,
    commission21: 0,
    tax_21: 0,
    vatOnCommission21: 0,
    taxableBase10_5: 0,
    commission10_5: 0,
    tax_105: 0,
    vatOnCommission10_5: 0,
    taxableCardInterest: 0,
    vatOnCardInterest: 0,
    nonComputable: 0,
    exempt: 0,
    departure_date: serviceDateFrom,
    return_date: serviceDateTo,
    ...overrides,
  };
}

describe("createVoucherService tax mapping", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getAfipFromRequest.mockResolvedValue(mocks.afipClient);
    mocks.getAgencyCUITFromRequest.mockResolvedValue(20401234567);
    mocks.getAgencyIdFromRequest.mockResolvedValue(10);
    mocks.resolveSalesPoint.mockResolvedValue(3);
    mocks.agencyArcaConfigFindUnique.mockResolvedValue({
      selectedSalesPoint: null,
    });
    mocks.qrToDataUrl.mockResolvedValue("data:image/png;base64,qr");

    mocks.afipClient.ElectronicBilling.getServerStatus.mockResolvedValue({
      AppServer: "OK",
      DbServer: "OK",
      AuthServer: "OK",
    });
    mocks.afipClient.ElectronicBilling.getLastVoucher.mockResolvedValue(120);
    mocks.afipClient.ElectronicBilling.getVoucherInfo.mockResolvedValue({
      CbteFch: "20260501",
    });
    mocks.afipClient.ElectronicBilling.createVoucher.mockResolvedValue({
      CAE: "12345678901234",
      CAEFchVto: "20260531",
    });
  });

  it("stops before reserving a number if ARCA disconnects during the exchange rate lookup", async () => {
    const billing = mocks.afipClient.ElectronicBilling;
    const onPrepared = vi.fn();
    billing.executeRequest.mockRejectedValueOnce(new Error("socket hang up"));
    const result = await createVoucherService(
      reqStub, 6, "12345678", 96,
      [baseServiceDetail({ sale_price: 1000, exempt: 1000 })],
      "DOL", undefined, "2026-05-10", undefined, { onPrepared },
    );
    expect(result).toMatchObject({ success: false, message: expect.stringContaining("preparar") });
    expect(billing.executeRequest).toHaveBeenCalledTimes(1);
    expect(onPrepared).not.toHaveBeenCalled();
    expect(billing.createVoucher).not.toHaveBeenCalled();
  });

  it("maps a group sale in pesos with both rates, exempt commission and non-taxable costs", async () => {
    const common = { v: 1, quantity: 10, currency: "ARS" } as const;
    const mixed = calculateInventoryTax({
      ...common, costTotal: 2315, sale: 463, vat21: 21, vat105: 10.5,
      exempt: 0, other: 0, commission: "automatic",
    });
    const exempt = calculateInventoryTax({
      ...common, costTotal: 1000, sale: 110, vat21: 0, vat105: 0,
      exempt: 15, other: 5, commission: "exempt",
    });
    const response = await createVoucherService(reqStub, 6, "12345678", 96, [
      baseServiceDetail({ sale_price: 463, ...mixed.fields }),
      baseServiceDetail({ sale_price: 110, ...exempt.fields }),
    ], "PES", undefined, "2026-05-10");
    expect(response.success).toBe(true);
    const payload = mocks.afipClient.ElectronicBilling.createVoucher.mock.calls[0][0];
    expect(payload).toMatchObject({
      ImpTotal: 573, ImpNeto: 400, ImpIVA: 63, ImpOpEx: 30, ImpTotConc: 80,
      Iva: expect.arrayContaining([
        { Id: 5, BaseImp: 200, Importe: 42 },
        { Id: 4, BaseImp: 200, Importe: 21 },
      ]),
    });
  });

  it("maps manual exempt totals to ImpOpEx and avoids IVA 0% taxable lines", async () => {
    const response = await createVoucherService(
      reqStub,
      6,
      "12345678",
      96,
      [baseServiceDetail({ sale_price: 6030 })],
      "PES",
      undefined,
      "2026-05-10",
      { total: 6030 },
    );

    expect(response.success).toBe(true);
    const payload =
      mocks.afipClient.ElectronicBilling.createVoucher.mock.calls[0][0];
    expect(payload.ImpTotal).toBe(6030);
    expect(payload.ImpNeto).toBe(0);
    expect(payload.ImpIVA).toBe(0);
    expect(payload.ImpTotConc).toBe(0);
    expect(payload.ImpOpEx).toBe(6030);
    expect(payload).not.toHaveProperty("Iva");
  });

  it("moves zero-IVA taxable bases to ImpOpEx for legacy/incorrect service data", async () => {
    const response = await createVoucherService(
      reqStub,
      6,
      "12345678",
      96,
      [baseServiceDetail({ sale_price: 1000, taxableBase21: 1000, tax_21: 0 })],
      "PES",
      undefined,
      "2026-05-10",
    );

    expect(response.success).toBe(true);
    const payload =
      mocks.afipClient.ElectronicBilling.createVoucher.mock.calls[0][0];
    expect(payload.ImpTotal).toBe(1000);
    expect(payload.ImpNeto).toBe(0);
    expect(payload.ImpIVA).toBe(0);
    expect(payload.ImpOpEx).toBe(1000);
    expect(payload.ImpTotConc).toBe(0);
    expect(payload).not.toHaveProperty("Iva");
  });

  it("preserves split between no gravado and exento when service data provides both", async () => {
    const response = await createVoucherService(
      reqStub,
      6,
      "12345678",
      96,
      [
        baseServiceDetail({
          sale_price: 1200,
          nonComputable: 200,
          exempt: 1000,
        }),
      ],
      "PES",
      undefined,
      "2026-05-10",
    );

    expect(response.success).toBe(true);
    const payload =
      mocks.afipClient.ElectronicBilling.createVoucher.mock.calls[0][0];
    expect(payload.ImpTotal).toBe(1200);
    expect(payload.ImpNeto).toBe(0);
    expect(payload.ImpIVA).toBe(0);
    expect(payload.ImpTotConc).toBe(200);
    expect(payload.ImpOpEx).toBe(1000);
    expect(payload).not.toHaveProperty("Iva");
  });

  it("omits Iva for Renatours' exempt USD invoice rejected with ARCA 10018", async () => {
    mocks.afipClient.ElectronicBilling.createVoucher.mockImplementationOnce(
      async (payload: Record<string, unknown>) => {
        if (payload.ImpIVA === 0 && "Iva" in payload) {
          throw new Error(
            "(10018) Si ImpIva es igual a 0 el objeto Iva y AlicIva no deben informarse.",
          );
        }
        return { CAE: "12345678901234", CAEFchVto: "20260930" };
      },
    );

    const response = await createVoucherService(
      reqStub,
      6,
      "12345678",
      96,
      [baseServiceDetail({ sale_price: 1770, exempt: 1721 })],
      "DOL",
      1514.5,
      "2026-09-21",
    );

    expect(response.success).toBe(true);
    const payload =
      mocks.afipClient.ElectronicBilling.createVoucher.mock.calls[0][0];
    expect(payload).toMatchObject({
      ImpTotal: 1770,
      ImpNeto: 0,
      ImpIVA: 0,
      ImpOpEx: 1770,
      MonId: "DOL",
      MonCotiz: 1514.5,
    });
    expect(payload).not.toHaveProperty("Iva");
  });

  it("maps mixed gravado + exento into taxable IVA lines plus ImpOpEx", async () => {
    const response = await createVoucherService(
      reqStub,
      6,
      "12345678",
      96,
      [
        baseServiceDetail({
          sale_price: 6560,
          taxableBase21: 1044.35,
          tax_21: 219.31,
        }),
      ],
      "PES",
      undefined,
      "2026-05-10",
    );

    expect(response.success).toBe(true);
    const payload =
      mocks.afipClient.ElectronicBilling.createVoucher.mock.calls[0][0];
    expect(payload.ImpTotal).toBe(6560);
    expect(payload.ImpNeto).toBe(1044.35);
    expect(payload.ImpIVA).toBe(219.31);
    expect(payload.ImpTotConc).toBe(0);
    expect(payload.ImpOpEx).toBe(5296.34);
    expect(payload.Iva).toEqual([{ Id: 5, BaseImp: 1044.35, Importe: 219.31 }]);
  });

  it("keeps AFIP payload balanced and avoids IVA lines with zero tax across scenarios", async () => {
    const scenarios = [
      {
        name: "gravado 21",
        services: [
          baseServiceDetail({
            sale_price: 1210,
            taxableBase21: 1000,
            tax_21: 210,
          }),
        ],
      },
      {
        name: "gravado 10.5",
        services: [
          baseServiceDetail({
            sale_price: 1105,
            taxableBase10_5: 1000,
            tax_105: 105,
          }),
        ],
      },
      {
        name: "mixto",
        services: [
          baseServiceDetail({
            sale_price: 2315,
            taxableBase21: 1000,
            tax_21: 210,
            taxableBase10_5: 1000,
            tax_105: 105,
          }),
        ],
      },
      {
        name: "no gravado + exento",
        services: [
          baseServiceDetail({
            sale_price: 2000,
            nonComputable: 500,
            exempt: 1500,
          }),
        ],
      },
      {
        name: "legacy base iva0",
        services: [
          baseServiceDetail({
            sale_price: 1300,
            taxableBase21: 1300,
            tax_21: 0,
          }),
        ],
      },
      {
        name: "manual total-only",
        services: [baseServiceDetail({ sale_price: 6030 })],
        manualTotals: { total: 6030 },
      },
    ] as const;

    for (const scenario of scenarios) {
      mocks.afipClient.ElectronicBilling.createVoucher.mockClear();

      const response = await createVoucherService(
        reqStub,
        6,
        "12345678",
        96,
        [...scenario.services],
        "PES",
        undefined,
        "2026-05-10",
        "manualTotals" in scenario ? scenario.manualTotals : undefined,
      );

      expect(response.success, scenario.name).toBe(true);
      const payload =
        mocks.afipClient.ElectronicBilling.createVoucher.mock.calls[0][0];
      const impTotal = Number(payload.ImpTotal || 0);
      const impNeto = Number(payload.ImpNeto || 0);
      const impIva = Number(payload.ImpIVA || 0);
      const impTotConc = Number(payload.ImpTotConc || 0);
      const impOpEx = Number(payload.ImpOpEx || 0);

      expect(
        Math.abs(impTotal - (impNeto + impIva + impTotConc + impOpEx)) <= 0.01,
        scenario.name,
      ).toBe(true);

      const ivaLines = Array.isArray(payload.Iva) ? payload.Iva : [];
      const hasZeroTaxLine = ivaLines.some(
        (line: { BaseImp?: number; Importe?: number }) =>
          Number(line.BaseImp || 0) > 0 &&
          Math.abs(Number(line.Importe || 0)) <= 0.01,
      );
      expect(hasZeroTaxLine, scenario.name).toBe(false);
    }
  });

  it("persists lifecycle checkpoints on both sides of the irreversible ARCA call", async () => {
    const onPrepared = vi.fn();
    const onAuthorized = vi.fn();

    const response = await createVoucherService(
      reqStub,
      6,
      "12345678",
      96,
      [baseServiceDetail({ sale_price: 1000, exempt: 1000 })],
      "PES",
      undefined,
      "2026-05-10",
      undefined,
      { onPrepared, onAuthorized },
    );

    expect(response.success).toBe(true);
    expect(onPrepared).toHaveBeenCalledTimes(1);
    expect(onAuthorized).toHaveBeenCalledTimes(1);
    expect(onPrepared.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.afipClient.ElectronicBilling.createVoucher.mock
        .invocationCallOrder[0],
    );
    expect(onAuthorized.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.afipClient.ElectronicBilling.createVoucher.mock
        .invocationCallOrder[0],
    );
    expect(onAuthorized).toHaveBeenCalledWith(
      expect.objectContaining({
        PtoVta: 3,
        CbteTipo: 6,
        CbteDesde: 121,
        CAE: "12345678901234",
      }),
    );
  });

  it("recovers an already authorized prepared voucher without issuing it again", async () => {
    mocks.afipClient.ElectronicBilling.getVoucherInfo.mockResolvedValueOnce({
      Concepto: 2,
      DocTipo: 96,
      DocNro: 12345678,
      CbteDesde: 121,
      CbteHasta: 121,
      CbteFch: 20260510,
      ImpTotal: 1000,
      MonId: "PES",
      MonCotiz: 1,
      CodAutorizacion: "12345678901234",
      FchVto: "20260531",
    });

    const recovered = await recoverPreparedVoucherService(reqStub, {
      PtoVta: 3,
      CbteTipo: 6,
      CbteDesde: 121,
      CbteHasta: 121,
      CbteFch: 20260510,
      Concepto: 2,
      DocTipo: 96,
      DocNro: 12345678,
      ImpTotal: 1000,
      MonId: "PES",
      MonCotiz: 1,
    });

    expect(recovered.status).toBe("AUTHORIZED");
    expect(
      mocks.afipClient.ElectronicBilling.createVoucher,
    ).not.toHaveBeenCalled();
    if (recovered.status === "AUTHORIZED") {
      expect(recovered.details).toEqual(
        expect.objectContaining({
          PtoVta: 3,
          CbteTipo: 6,
          CbteDesde: 121,
          CAE: "12345678901234",
        }),
      );
      expect(recovered.qrBase64).toBe("data:image/png;base64,qr");
    }
  });
});

describe("WSFE authorization and recovery for numbered invoices", () => {
  const voucher = {
    PtoVta: 3, CbteTipo: 6, CbteDesde: 121, CbteHasta: 121, CbteFch: 20260510,
    DocTipo: 96, DocNro: 12345678, MonId: "PES", MonCotiz: 1, ImpTotal: 121,
  };
  const issuer = { cuit: "20401234567", environment: "production" as const };
  const send = vi.fn();
  const session = {
    client: mocks.afipClient as unknown as import("@/services/afip/afipConfig").AfipClient,
    issuer,
    submitInvoice: send,
    submitCreditNote: vi.fn(),
  };
  const billing = mocks.afipClient.ElectronicBilling;

  function envelope(result: string, CAE: string, number = 121) {
    return {
      FECAESolicitarResult: {
        FeCabResp: { Cuit: issuer.cuit, CantReg: 1, PtoVta: 3, CbteTipo: 6, Resultado: result, Reproceso: "N" },
        FeDetResp: {
          FECAEDetResponse: [{
            CbteDesde: number, CbteHasta: number, Resultado: result, CAE, CAEFchVto: "20260521",
            Observaciones: { Obs: [{ Code: 1001, Msg: "Receptor inválido en el simulador" }] },
          }],
        },
      },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    billing.getLastVoucher.mockResolvedValue(120);
    billing.getVoucherInfo.mockResolvedValue(null);
    mocks.qrToDataUrl.mockResolvedValue("data:image/png;base64,local");
    send.mockResolvedValue(envelope("A", "99990000001234"));
  });

  it("encodes the date, issuer, amount, currency and CAE actually authorized by ARCA", async () => {
    const beforeSubmit = vi.fn().mockResolvedValue(undefined);
    const response = await submitPreparedInvoiceVoucher(reqStub, session, voucher, true, beforeSubmit);

    expect(response).toMatchObject({ success: true, details: { CAE: "99990000001234", CAEFchVto: "2026-05-21" } });
    expect(beforeSubmit.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
    const text = mocks.qrToDataUrl.mock.calls[0][0] as string;
    expect(text).toMatch(/^https:\/\/www\.arca\.gob\.ar\/fe\/qr\/\?p=/);
    const data = JSON.parse(Buffer.from(text.split("?p=")[1], "base64").toString("utf8"));
    expect(data).toEqual({
      ver: 1, fecha: "2026-05-10", cuit: Number(issuer.cuit), ptoVta: 3, tipoCmp: 6,
      nroCmp: 121, importe: 121, moneda: "PES", ctz: 1, tipoDocRec: 96,
      nroDocRec: 12345678, tipoCodAut: "E", codAut: 99990000001234,
    });
  });

  it("treats a numbered voucher found before the first send as occupied, even with matching fields", async () => {
    billing.getVoucherInfo.mockResolvedValue({ ...voucher, CAE: "99990000001234", CAEFchVto: "20260521" });
    const response = await submitPreparedInvoiceVoucher(reqStub, session, voucher, true);
    expect(response).toMatchObject({ success: false, occupiedBeforeSubmission: true });
    expect(send).not.toHaveBeenCalled();
  });

  it("resends the exact reserved payload after a confirmed absence and repeats neither numbering nor currency selection", async () => {
    const response = await submitPreparedInvoiceVoucher(reqStub, session, voucher);
    expect(response.success).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(voucher);
    expect(billing.getLastVoucher).toHaveBeenCalledTimes(1);
    expect(billing.getLastVoucher).toHaveBeenCalledWith(3, 6);
  });

  it.each(["", "00000000000000", "inventado"])("refuses an invalid authorization code (%s)", async (cae) => {
    send.mockResolvedValue(envelope("A", cae));
    expect(await submitPreparedInvoiceVoucher(reqStub, session, voucher, true)).toMatchObject({ success: false });
    expect(mocks.qrToDataUrl).not.toHaveBeenCalled();
  });

  it("keeps an ambiguous or unavailable transport pending and only classifies an exact rejection after consultation", async () => {
    billing.getVoucherInfo.mockRejectedValueOnce(new Error("Sin conexión simulada"));
    expect(await submitPreparedInvoiceVoucher(reqStub, session, voucher)).toMatchObject({ success: false });
    expect(send).not.toHaveBeenCalled();

    send.mockResolvedValueOnce(envelope("R", "", 122));
    expect(await submitPreparedInvoiceVoucher(reqStub, session, voucher, true))
      .not.toHaveProperty("rejected");

    send.mockResolvedValueOnce(envelope("R", ""));
    expect(await submitPreparedInvoiceVoucher(reqStub, session, voucher, true)).toEqual({
      success: false, rejected: true, message: "Receptor inválido en el simulador",
    });
    expect(mocks.qrToDataUrl).not.toHaveBeenCalled();
  });
});
