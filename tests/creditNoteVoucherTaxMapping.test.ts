import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AfipClient } from "@/services/afip/afipConfig";
import {
  prepareCreditNoteVoucher,
  type CreditNoteVoucherContext,
} from "@/services/afip/creditNoteService";

const getLastVoucher = vi.fn();
const getVoucherInfo = vi.fn();
const context: CreditNoteVoucherContext = {
  client: {
    ElectronicBilling: { getLastVoucher, getVoucherInfo },
  } as unknown as AfipClient,
  issuer: { cuit: "20401234567", environment: "testing" },
  salesPoint: 3,
  submitCreditNote: vi.fn(),
};

function detail(overrides: Record<string, unknown> = {}) {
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
    ...overrides,
  };
}

describe("credit-note voucher tax mapping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getLastVoucher.mockResolvedValue(44);
    getVoucherInfo.mockResolvedValue({ CbteFch: "20260501" });
  });

  it("keeps regular taxed breakdown in IVA and neto gravado", async () => {
    const payload = await prepareCreditNoteVoucher(
      context,
      8,
      "12345678",
      96,
      [detail({ sale_price: 1210, taxableBase21: 1000, tax_21: 210 })],
      "PES",
      undefined,
      "2026-05-10",
      [{ Tipo: 6, PtoVta: 3, Nro: 100 }],
      [],
    );
    expect(payload.ImpTotal).toBe(1210);
    expect(payload.ImpNeto).toBe(1000);
    expect(payload.ImpIVA).toBe(210);
    expect(payload.ImpTotConc).toBe(0);
    expect(payload.ImpOpEx).toBe(0);
    expect(payload.Iva).toEqual([{ Id: 5, BaseImp: 1000, Importe: 210 }]);
  });

  it("moves zero-IVA legacy base to ImpOpEx instead of IVA list", async () => {
    const payload = await prepareCreditNoteVoucher(
      context,
      8,
      "12345678",
      96,
      [detail({ sale_price: 1000, taxableBase21: 1000, tax_21: 0 })],
      "PES",
      undefined,
      "2026-05-10",
      [{ Tipo: 6, PtoVta: 3, Nro: 100 }],
      [],
    );
    expect(payload.ImpTotal).toBe(1000);
    expect(payload.ImpNeto).toBe(0);
    expect(payload.ImpIVA).toBe(0);
    expect(payload.ImpTotConc).toBe(0);
    expect(payload.ImpOpEx).toBe(1000);
    expect(payload).not.toHaveProperty("Iva");
  });

  it("splits no gravado and exento into their dedicated AFIP fields", async () => {
    const payload = await prepareCreditNoteVoucher(
      context,
      8,
      "12345678",
      96,
      [detail({ sale_price: 1200, nonComputable: 200, exempt: 1000 })],
      "PES",
      undefined,
      "2026-05-10",
      [{ Tipo: 6, PtoVta: 3, Nro: 100 }],
      [],
    );
    expect(payload.ImpTotal).toBe(1200);
    expect(payload.ImpNeto).toBe(0);
    expect(payload.ImpIVA).toBe(0);
    expect(payload.ImpTotConc).toBe(200);
    expect(payload.ImpOpEx).toBe(1000);
    expect(payload).not.toHaveProperty("Iva");
  });

  it("maps mixed gravado + exento into IVA taxable lines plus ImpOpEx", async () => {
    const payload = await prepareCreditNoteVoucher(
      context,
      8,
      "12345678",
      96,
      [detail({ sale_price: 6560, taxableBase21: 1044.35, tax_21: 219.31 })],
      "PES",
      undefined,
      "2026-05-10",
      [{ Tipo: 6, PtoVta: 3, Nro: 100 }],
      [],
    );
    expect(payload.ImpTotal).toBe(6560);
    expect(payload.ImpNeto).toBe(1044.35);
    expect(payload.ImpIVA).toBe(219.31);
    expect(payload.ImpTotConc).toBe(0);
    expect(payload.ImpOpEx).toBe(5296.34);
    expect(payload.Iva).toEqual([{ Id: 5, BaseImp: 1044.35, Importe: 219.31 }]);
  });
});
