// src/services/afip/createVoucherService.ts
import type { NextApiRequest } from "next";
import {
  getAfipFromRequest,
  getAgencyCUITFromRequest,
  getAgencyIdFromRequest,
  type AfipClient,
  type AfipIssuanceSession,
} from "@/services/afip/afipConfig";
import { resolveSalesPoint } from "@/services/afip/salesPoints";
import { arcaRequest, ArcaConnectionError } from "@/services/afip/arcaRequest";
import qrcode from "qrcode";
import { Prisma } from "@prisma/client";
import {
  computeManualTotals,
  type ManualTotalsInput,
} from "@/services/afip/manualTotals";
import prisma from "@/lib/prisma";
import { isDateKey, todayDateKeyInBuenosAires, toDateKeyInBuenosAires } from "@/lib/buenosAiresDate";
import { getInvoiceCae } from "@/utils/invoiceFiscalAuthorization";

/** ---------------- Tipos ---------------- */
interface VoucherResponse {
  success: boolean;
  message: string;
  rejected?: boolean;
  occupiedBeforeSubmission?: boolean;
  details?: Prisma.JsonObject;
  qrBase64?: string;
}

export interface VoucherLifecycleHooks {
  agencyId?: number;
  session?: AfipIssuanceSession;
  onPrepared?: (voucherData: Prisma.JsonObject) => Promise<void>;
  onSubmitting?: () => Promise<void>;
  onAuthorized?: (details: Prisma.JsonObject) => Promise<void>;
}

export type VoucherRecoveryResponse =
  | {
      status: "AUTHORIZED";
      details: Prisma.JsonObject;
      qrBase64: string;
    }
  | { status: "NOT_FOUND" }
  | { status: "CONFLICT"; message: string }
  | { status: "ERROR"; message: string };

interface IVAEntry {
  Id: number;
  BaseImp: number;
  Importe: number;
}

type ServerStatus = { AppServer: string; DbServer: string; AuthServer: string };
type LastInfo = { CbteFch?: string | number } | null;

const round2 = (value: number): number => Number(value.toFixed(2));

function jsonNumber(value: Prisma.JsonValue | undefined): number {
  return Number(value ?? Number.NaN);
}

function jsonString(value: Prisma.JsonValue | undefined): string {
  return String(value ?? "").trim();
}

function sameMoney(
  left: Prisma.JsonValue | undefined,
  right: unknown,
): boolean {
  const a = Number(left);
  const b = Number(right);
  return Number.isFinite(a) && Number.isFinite(b) && Math.round(a * 100) === Math.round(b * 100);
}

function sameNumberWhenReturned(
  prepared: Prisma.JsonObject,
  existing: Record<string, unknown>,
  key: string,
  tolerance = 0,
): boolean {
  if (existing[key] === undefined || existing[key] === null) return true;
  const left = Number(prepared[key]);
  const right = Number(existing[key]);
  return (
    Number.isFinite(left) &&
    Number.isFinite(right) &&
    Math.abs(left - right) <= tolerance
  );
}

function voucherMatchesPrepared(
  prepared: Prisma.JsonObject,
  existing: Record<string, unknown>,
): boolean {
  return (
    jsonNumber(prepared.DocTipo) === Number(existing.DocTipo) &&
    jsonNumber(prepared.DocNro) === Number(existing.DocNro) &&
    jsonNumber(prepared.CbteFch) === Number(existing.CbteFch) &&
    jsonString(prepared.MonId).toUpperCase() ===
      String(existing.MonId ?? "")
        .trim()
        .toUpperCase() &&
    sameMoney(prepared.ImpTotal, existing.ImpTotal) &&
    sameNumberWhenReturned(prepared, existing, "PtoVta") &&
    sameNumberWhenReturned(prepared, existing, "CbteTipo") &&
    sameNumberWhenReturned(prepared, existing, "CbteDesde") &&
    sameNumberWhenReturned(prepared, existing, "CbteHasta") &&
    sameNumberWhenReturned(prepared, existing, "Concepto") &&
    sameNumberWhenReturned(prepared, existing, "FchServDesde") &&
    sameNumberWhenReturned(prepared, existing, "FchServHasta") &&
    sameNumberWhenReturned(prepared, existing, "FchVtoPago") &&
    sameNumberWhenReturned(prepared, existing, "ImpTotConc", 0.01) &&
    sameNumberWhenReturned(prepared, existing, "ImpOpEx", 0.01) &&
    sameNumberWhenReturned(prepared, existing, "ImpNeto", 0.01) &&
    sameNumberWhenReturned(prepared, existing, "ImpIVA", 0.01) &&
    sameNumberWhenReturned(prepared, existing, "MonCotiz", 0.000001) &&
    sameNumberWhenReturned(
      prepared,
      existing,
      "CondicionIVAReceptorId",
    )
  );
}

function voucherDate(value: unknown): string {
  return String(value ?? "").trim().replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
}

function readAuthorization(caeValue: unknown, expiryValue: unknown) {
  const CAE = getInvoiceCae({ voucherData: { CAE: caeValue } });
  const CAEFchVto = voucherDate(expiryValue);
  return CAE && isDateKey(CAEFchVto) ? { CAE, CAEFchVto } : null;
}

async function generateVoucherQrBase64(
  agencyCUIT: number,
  details: Prisma.JsonObject,
): Promise<string> {
  const qrPayload = {
    ver: 1,
    fecha: voucherDate(details.CbteFch),
    cuit: agencyCUIT,
    ptoVta: Number(details.PtoVta),
    tipoCmp: Number(details.CbteTipo),
    nroCmp: Number(details.CbteDesde),
    importe: Number(details.ImpTotal),
    moneda: String(details.MonId),
    ctz: Number(details.MonCotiz),
    tipoDocRec: Number(details.DocTipo),
    nroDocRec: Number(details.DocNro),
    tipoCodAut: "E",
    codAut: Number(details.CAE),
  };

  if (
    !isDateKey(qrPayload.fecha) ||
    !/^\d{11}$/.test(String(agencyCUIT)) ||
    !readAuthorization(details.CAE, details.CAEFchVto)
  ) {
    throw new Error("No se pudo reconstruir el QR del comprobante autorizado.");
  }

  return qrcode.toDataURL(
    `https://www.arca.gob.ar/fe/qr/?p=${Buffer.from(
      JSON.stringify(qrPayload),
    ).toString("base64")}`,
  );
}

export async function recoverPreparedVoucherService(
  req: NextApiRequest,
  prepared: Prisma.JsonObject,
  session?: AfipIssuanceSession,
): Promise<VoucherRecoveryResponse> {
  try {
    const ptoVta = jsonNumber(prepared.PtoVta);
    const cbteTipo = jsonNumber(prepared.CbteTipo);
    const voucherNumber = jsonNumber(prepared.CbteDesde);
    if (
      !Number.isInteger(ptoVta) ||
      ptoVta <= 0 ||
      !Number.isInteger(cbteTipo) ||
      cbteTipo <= 0 ||
      !Number.isInteger(voucherNumber) ||
      voucherNumber <= 0
    ) {
      return {
        status: "ERROR",
        message: "El intento guardado no tiene una numeración ARCA válida.",
      };
    }

    const afipClient = session?.client ?? await getAfipFromRequest(req);
    const existing = (await arcaRequest(
      afipClient.ElectronicBilling.getVoucherInfo(voucherNumber, ptoVta, cbteTipo),
      "pending",
    )) as Record<string, unknown> | null;

    if (existing === null) {
      const lastVoucher = Number(
        await arcaRequest(afipClient.ElectronicBilling.getLastVoucher(ptoVta, cbteTipo), "pending"),
      );
      if (Number.isInteger(lastVoucher) && lastVoucher === voucherNumber - 1) {
        return { status: "NOT_FOUND" };
      }
      return {
        status: "ERROR",
        message:
          "ARCA no permitió confirmar si el comprobante pendiente fue autorizado.",
      };
    }

    if (
      !existing ||
      !voucherMatchesPrepared(prepared, existing) ||
      (existing.Resultado != null && existing.Resultado !== "A") ||
      (existing.EmisionTipo != null && existing.EmisionTipo !== "CAE") ||
      (session && existing.Cuit != null && String(existing.Cuit) !== session.issuer.cuit)
    ) {
      return {
        status: "CONFLICT",
        message:
          "El número reservado en ARCA pertenece a otro comprobante. El intento requiere revisión antes de continuar.",
      };
    }

    const authorization = readAuthorization(
      existing.CodAutorizacion ?? existing.CAE ?? existing.CodAut,
      existing.FchVto ?? existing.CAEFchVto ?? existing.FchVtoCAE,
    );
    if (!authorization) {
      return {
        status: "ERROR",
        message: "ARCA devolvió el comprobante sin un CAE y vencimiento válidos.",
      };
    }

    const details: Prisma.JsonObject = { ...prepared, ...authorization, Resultado: "A" };
    const agencyCUIT = session ? Number(session.issuer.cuit) : await getAgencyCUITFromRequest(req);
    const qrBase64 = await generateVoucherQrBase64(agencyCUIT, details);
    return { status: "AUTHORIZED", details, qrBase64 };
  } catch (error) {
    return {
      status: "ERROR",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Reconcile exact identity before resending the same durable WSFE payload. */
export async function submitPreparedInvoiceVoucher(
  req: NextApiRequest,
  session: AfipIssuanceSession,
  prepared: Prisma.JsonObject,
  initialSubmission = false,
  beforeSubmit?: () => Promise<void>,
): Promise<VoucherResponse> {
  const prior = await recoverPreparedVoucherService(req, prepared, session);
  if (prior.status === "AUTHORIZED" && !initialSubmission) {
    return { success: true, message: "Factura recuperada.", ...prior };
  }
  if (prior.status === "AUTHORIZED" || (initialSubmission && prior.status === "CONFLICT")) {
    return {
      success: false,
      occupiedBeforeSubmission: true,
      message: "El número reservado en ARCA ya está ocupado. Iniciá un nuevo intento para obtener la numeración actual.",
    };
  }
  if (prior.status !== "NOT_FOUND") {
    return { success: false, message: prior.message };
  }
  if (!session.submitInvoice) {
    return { success: false, message: "Falta el servicio de emisión de facturas de ARCA." };
  }

  await beforeSubmit?.();
  const raw = await arcaRequest(session.submitInvoice(prepared), "pending") as {
    FECAESolicitarResult?: {
      FeCabResp?: Record<string, unknown>;
      FeDetResp?: { FECAEDetResponse?: unknown };
    };
  };
  const result = raw?.FECAESolicitarResult;
  const header = result?.FeCabResp;
  const rows = result?.FeDetResp?.FECAEDetResponse;
  const [detail, extra] = (Array.isArray(rows) ? rows : [rows]) as Record<string, unknown>[];
  if (
    !header || !detail || extra ||
    String(header.Cuit) !== session.issuer.cuit ||
    Number(header.CantReg) !== 1 ||
    Number(header.PtoVta) !== Number(prepared.PtoVta) ||
    Number(header.CbteTipo) !== Number(prepared.CbteTipo) ||
    Number(detail.CbteDesde) !== Number(prepared.CbteDesde) ||
    Number(detail.CbteHasta) !== Number(prepared.CbteHasta) ||
    !sameNumberWhenReturned(prepared, detail, "DocTipo") ||
    !sameNumberWhenReturned(prepared, detail, "DocNro") ||
    !sameNumberWhenReturned(prepared, detail, "CbteFch")
  ) {
    return { success: false, message: "ARCA no confirmó la identidad del comprobante. Recuperá el intento." };
  }

  if (header.Resultado === "A" && detail.Resultado === "A" && header.Reproceso === "N") {
    const authorization = readAuthorization(detail.CAE, detail.CAEFchVto);
    if (!authorization) {
      return { success: false, message: "ARCA no confirmó un CAE y vencimiento válidos. Recuperá el intento." };
    }
    const details: Prisma.JsonObject = { ...prepared, ...authorization, Resultado: "A" };
    const qrBase64 = await generateVoucherQrBase64(Number(session.issuer.cuit), details);
    return { success: true, message: "Factura autorizada.", details, qrBase64 };
  }

  const confirmed = await recoverPreparedVoucherService(req, prepared, session);
  if (confirmed.status === "AUTHORIZED") {
    return { success: true, message: "Factura recuperada.", ...confirmed };
  }
  if (
    confirmed.status === "NOT_FOUND" && header.Resultado === "R" &&
    detail.Resultado === "R" && /^0*$/.test(String(detail.CAE ?? "").trim())
  ) {
    const obs = (detail.Observaciones as { Obs?: { Msg?: string } | { Msg?: string }[] } | undefined)?.Obs;
    const messages = (Array.isArray(obs) ? obs : [obs]).flatMap((item) => item?.Msg ? [item.Msg] : []);
    return {
      success: false,
      rejected: true,
      message: messages.join(" · ") || "ARCA rechazó el comprobante.",
    };
  }
  return {
    success: false,
    message: confirmed.status === "NOT_FOUND"
      ? "ARCA no confirmó la autorización. Recuperá el intento más tarde."
      : confirmed.message,
  };
}

function splitZeroVatEntries(entries: IVAEntry[]): {
  taxableEntries: IVAEntry[];
  zeroVatBase: number;
} {
  let zeroVatBase = 0;
  const taxableEntries: IVAEntry[] = [];

  entries.forEach((entry) => {
    const base = round2(Number(entry.BaseImp || 0));
    const importe = round2(Number(entry.Importe || 0));
    if (base <= 0 && importe <= 0) return;

    if (Math.abs(importe) <= 0.01) {
      zeroVatBase = round2(zeroVatBase + Math.max(base, 0));
      return;
    }

    taxableEntries.push({
      Id: entry.Id,
      BaseImp: base,
      Importe: importe,
    });
  });

  return { taxableEntries, zeroVatBase };
}

function getAfipErrorDetails(err: unknown): Record<string, unknown> {
  if (!err || typeof err !== "object") return { message: String(err ?? "") };
  const anyErr = err as {
    message?: unknown;
    response?: { status?: unknown; statusText?: unknown; data?: unknown };
    status?: unknown;
    statusText?: unknown;
    data?: unknown;
  };
  return {
    message: anyErr.message ?? String(err),
    status: anyErr.response?.status ?? anyErr.status,
    statusText: anyErr.response?.statusText ?? anyErr.statusText,
    responseData: anyErr.response?.data ?? anyErr.data,
  };
}

// /** -------------- Helpers de contexto (AFIP + CUIT) -------------- */
// function parseCUIT(raw?: string | null): number {
//   const digits = (raw ?? "").replace(/\D/g, "");
//   return digits ? parseInt(digits, 10) : 0;
// }

// async function resolveAgencyCUITFromRequest(
//   req: NextApiRequest,
// ): Promise<number> {
//   const userIdHeader = req.headers["x-user-id"];
//   const uid =
//     typeof userIdHeader === "string"
//       ? parseInt(userIdHeader, 10)
//       : Array.isArray(userIdHeader)
//         ? parseInt(userIdHeader[0] ?? "", 10)
//         : NaN;

//   if (!Number.isNaN(uid) && uid > 0) {
//     // Buscamos la agencia del usuario y su CUIT (tax_id)
//     const user = await prisma.user.findUnique({
//       where: { id_user: uid },
//       select: { id_agency: true },
//     });

//     if (user?.id_agency) {
//       const agency = await prisma.agency.findUnique({
//         where: { id_agency: user.id_agency },
//         select: { tax_id: true },
//       });
//       const cuit = parseCUIT(agency?.tax_id);
//       if (cuit) return cuit;
//     }
//   }

//   // Sin fallback a .env: si no hay CUIT, cortamos acá.
//   throw new Error("No se pudo resolver el CUIT de la agencia del usuario.");
// }

/** -------------- Cotización con AFIP (últimos 5 días hábiles) -------------- */
function isWeekend(date: Date): boolean {
  const d = date.getDay();
  return d === 0 || d === 6;
}

async function getValidExchangeRate(
  client: AfipClient,
  currency: string,
  startDate: Date,
  testing: boolean,
): Promise<number> {
  const date = new Date(startDate);
  for (let i = 0; i < 5; i++) {
    if (isWeekend(date)) {
      date.setDate(date.getDate() - 1);
      continue;
    }
    const formatted = (toDateKeyInBuenosAires(date) ?? "").replace(/-/g, "");
    try {
      const resp = await arcaRequest(
        client.ElectronicBilling.executeRequest(
          "FEParamGetCotizacion",
          { MonId: currency, FchCotiz: formatted },
        ),
        "prepare",
      );
      const rateStr = resp?.ResultGet?.MonCotiz;
      const rate = rateStr ? parseFloat(rateStr) : NaN;
      if (!Number.isNaN(rate) && rate > 0) return rate;
    } catch (error) {
      if (error instanceof ArcaConnectionError) throw error;
      // intento siguiente día
    }
    date.setDate(date.getDate() - 1);
  }

  if (testing) {
    console.warn("[createVoucherService] Testing mode: defaulting rate to 1");
    return 1;
  }
  throw new Error("No se pudo obtener cotización");
}

/** -------------- Servicio principal -------------- */
export async function createVoucherService(
  req: NextApiRequest, // necesitamos el request para detectar la agencia del usuario
  tipoFactura: number,
  receptorDocNumber: string,
  receptorDocTipo: number,
  serviceDetails: Array<{
    sale_price: number;
    taxableBase21: number;
    commission21: number;
    tax_21: number;
    vatOnCommission21: number;
    taxableBase10_5?: number | null;
    commission10_5?: number | null;
    tax_105?: number | null;
    vatOnCommission10_5?: number | null;
    taxableCardInterest?: number | null;
    vatOnCardInterest?: number | null;
    nonComputable?: number | null;
    exempt?: number | null;
    return_date: Date;
    departure_date: Date;
  }>,
  currency: string,
  exchangeRateManual?: number,
  invoiceDate?: string,
  manualTotals?: ManualTotalsInput,
  lifecycle?: VoucherLifecycleHooks,
): Promise<VoucherResponse> {
  try {
    // 1) Resolver AFIP según la agencia del usuario + CUIT real de esa agencia
    const { session } = lifecycle ?? {};
    const afipClient = session?.client ?? await getAfipFromRequest(req);
    const agencyCUIT = session ? Number(session.issuer.cuit) : await getAgencyCUITFromRequest(req);

    let adjustedTotal = 0;
    let totalIVA = 0;
    let neto = 0;
    let mergedIvaEntries: IVAEntry[] = [];
    let impTotConc = 0;
    let impOpEx = 0;

    if (manualTotals) {
      const manual = computeManualTotals(manualTotals);
      if (!manual.ok) {
        return { success: false, message: manual.error };
      }
      adjustedTotal = manual.result.impTotal;
      impOpEx = parseFloat(
        manual.result.ivaEntries
          .filter((entry) => entry.Id === 3)
          .reduce((sum, entry) => sum + Number(entry.BaseImp || 0), 0)
          .toFixed(2),
      );
      mergedIvaEntries = manual.result.ivaEntries
        .filter((entry) => entry.Id !== 3)
        .map((entry) => ({
          Id: entry.Id,
          BaseImp: parseFloat(Number(entry.BaseImp || 0).toFixed(2)),
          Importe: parseFloat(Number(entry.Importe || 0).toFixed(2)),
        }));
      totalIVA = parseFloat(
        mergedIvaEntries
          .reduce((sum, entry) => sum + entry.Importe, 0)
          .toFixed(2),
      );
      neto = parseFloat(
        mergedIvaEntries
          .reduce((sum, entry) => sum + entry.BaseImp, 0)
          .toFixed(2),
      );
    } else {
      // 2) Totales
      const saleTotal = serviceDetails.reduce(
        (sum, s) => sum + s.sale_price,
        0,
      );
      const interestBase = serviceDetails.reduce(
        (sum, s) => sum + (s.taxableCardInterest ?? 0),
        0,
      );
      const interestVat = serviceDetails.reduce(
        (sum, s) => sum + (s.vatOnCardInterest ?? 0),
        0,
      );
      adjustedTotal = parseFloat(
        (saleTotal + interestBase + interestVat).toFixed(2),
      );

      // 3) IVA
      const base21 = serviceDetails.reduce(
        (sum, s) => sum + s.taxableBase21 + s.commission21,
        0,
      );
      const imp21 = serviceDetails.reduce(
        (sum, s) => sum + s.tax_21 + s.vatOnCommission21,
        0,
      );
      const base10_5 = serviceDetails.reduce(
        (sum, s) => sum + (s.taxableBase10_5 ?? 0) + (s.commission10_5 ?? 0),
        0,
      );
      const imp10_5 = serviceDetails.reduce(
        (sum, s) => sum + (s.tax_105 ?? 0) + (s.vatOnCommission10_5 ?? 0),
        0,
      );
      const explicitNoGravado = round2(
        serviceDetails.reduce(
          (sum, s) => sum + Number(s.nonComputable ?? 0),
          0,
        ),
      );
      const explicitExento = round2(
        serviceDetails.reduce((sum, s) => sum + Number(s.exempt ?? 0), 0),
      );

      const ivaEntries: IVAEntry[] = [];
      if (base21 || imp21)
        ivaEntries.push({
          Id: 5,
          BaseImp: +base21.toFixed(2),
          Importe: +imp21.toFixed(2),
        });
      if (base10_5 || imp10_5)
        ivaEntries.push({
          Id: 4,
          BaseImp: +base10_5.toFixed(2),
          Importe: +imp10_5.toFixed(2),
        });
      if (interestBase || interestVat)
        ivaEntries.push({
          Id: 5,
          BaseImp: +interestBase.toFixed(2),
          Importe: +interestVat.toFixed(2),
        });

      mergedIvaEntries = Object.values(
        ivaEntries.reduce(
          (acc, cur) => {
            if (!acc[cur.Id]) acc[cur.Id] = { ...cur };
            else {
              acc[cur.Id].BaseImp += cur.BaseImp;
              acc[cur.Id].Importe += cur.Importe;
            }
            return acc;
          },
          {} as Record<number, IVAEntry>,
        ),
      ).map((e) => ({
        Id: e.Id,
        BaseImp: parseFloat(e.BaseImp.toFixed(2)),
        Importe: parseFloat(e.Importe.toFixed(2)),
      }));

      const { taxableEntries, zeroVatBase } =
        splitZeroVatEntries(mergedIvaEntries);
      mergedIvaEntries = taxableEntries;

      totalIVA = parseFloat(
        mergedIvaEntries.reduce((sum, e) => sum + e.Importe, 0).toFixed(2),
      );
      const netoCalculado = parseFloat((adjustedTotal - totalIVA).toFixed(2));
      const netoGravado = parseFloat(
        mergedIvaEntries.reduce((sum, e) => sum + e.BaseImp, 0).toFixed(2),
      );
      const conceptosNoGravados = parseFloat(
        (
          netoCalculado -
          netoGravado -
          explicitNoGravado -
          explicitExento -
          zeroVatBase
        ).toFixed(2),
      );

      if (conceptosNoGravados < -0.01) {
        return {
          success: false,
          message:
            "No se pudo emitir: el neto gravado supera el neto total calculado. Revisá el desglose fiscal.",
        };
      }

      neto = netoGravado;
      impTotConc = explicitNoGravado;
      impOpEx = round2(
        explicitExento +
          zeroVatBase +
          (conceptosNoGravados > 0 ? conceptosNoGravados : 0),
      );
    }

    // 4) Estado AFIP / pto. de venta / numeración
    const status =
      (await arcaRequest(afipClient.ElectronicBilling.getServerStatus(), "prepare")) as ServerStatus;
    if (
      status.AppServer !== "OK" ||
      status.DbServer !== "OK" ||
      status.AuthServer !== "OK"
    ) {
      throw new Error("AFIP no disponible");
    }

    const agencyId = lifecycle?.agencyId ?? await getAgencyIdFromRequest(req);
    const pref = await prisma.agencyArcaConfig.findUnique({
      where: { agencyId },
      select: { selectedSalesPoint: true },
    });
    const ptoVta = await resolveSalesPoint(
      afipClient,
      pref?.selectedSalesPoint ?? null,
    );

    const lastVoucherRaw = await arcaRequest(
      afipClient.ElectronicBilling.getLastVoucher(ptoVta, tipoFactura),
      "prepare",
    );
    const lastVoucherNumber = Number(lastVoucherRaw);
    if (!Number.isFinite(lastVoucherNumber) || lastVoucherNumber < 0) {
      throw new Error("No se pudo obtener el ultimo comprobante.");
    }
    const next = lastVoucherNumber + 1;
    if (next > 99999999) {
      throw new Error(
        "El numero de comprobante supera el maximo permitido. Crea un nuevo punto de venta.",
      );
    }

    const lastInfo =
      lastVoucherNumber > 0
        ? ((await arcaRequest(
            afipClient.ElectronicBilling.getVoucherInfo(lastVoucherNumber, ptoVta, tipoFactura),
            "prepare",
          )) as LastInfo)
        : null;
    const lastDate = lastInfo ? parseInt(String(lastInfo.CbteFch), 10) : null;

    // 5) Fechas
    const todayStrFallback = todayDateKeyInBuenosAires().replace(/-/g, "");

    const cbteFch = invoiceDate
      ? parseInt(invoiceDate.replace(/-/g, ""), 10)
      : lastDate && Number(todayStrFallback) < lastDate
        ? lastDate
        : Number(todayStrFallback);

    const condId = tipoFactura === 6 ? 5 : 1;

    const cotiz =
      currency === "PES"
        ? 1
        : (exchangeRateManual ??
          (await getValidExchangeRate(
            afipClient,
            currency,
            new Date(Date.now() - 86400000),
            session ? session.issuer.environment === "testing" : process.env.AFIP_ENV === "testing",
          )));

    const fmt = (d: Date) =>
      parseInt((toDateKeyInBuenosAires(d) ?? "").replace(/-/g, ""), 10);
    const allFrom = serviceDetails.map((s) => fmt(s.departure_date));
    const allTo = serviceDetails.map((s) => fmt(s.return_date));
    const FchServDesde = Math.min(...allFrom);
    const FchServHasta = Math.max(...allTo);
    const FchVtoPago = cbteFch;

    // 6) Envío a AFIP
    const voucherData: Prisma.JsonObject = {
      CantReg: 1,
      PtoVta: ptoVta,
      CbteTipo: tipoFactura,
      Concepto: 2,
      DocTipo: receptorDocTipo,
      DocNro: Number(receptorDocNumber),
      CbteDesde: next,
      CbteHasta: next,
      CbteFch: cbteFch,
      FchServDesde,
      FchServHasta,
      FchVtoPago,
      ImpTotal: adjustedTotal,
      ImpTotConc: impTotConc,
      ImpOpEx: impOpEx,
      ImpNeto: neto,
      ImpIVA: totalIVA,
      MonId: currency,
      MonCotiz: cotiz,
      ...(totalIVA > 0 && mergedIvaEntries.length > 0
        ? { Iva: mergedIvaEntries as unknown as Prisma.JsonArray }
        : {}),
      CondicionIVAReceptorId: condId,
    };

    await lifecycle?.onPrepared?.(voucherData);

    if (session) {
      return await submitPreparedInvoiceVoucher(req, session, voucherData, true, lifecycle?.onSubmitting);
    }

    const created =
      await arcaRequest(afipClient.ElectronicBilling.createVoucher(voucherData), "pending");
    const authorization = readAuthorization(created.CAE, created.CAEFchVto);
    if (!authorization || (created.Resultado != null && created.Resultado !== "A")) {
      return { success: false, message: "ARCA no devolvió un CAE válido." };
    }

    const details = { ...voucherData, ...authorization, Resultado: "A" } as Prisma.JsonObject;
    await lifecycle?.onAuthorized?.(details);
    const qrBase64 = await generateVoucherQrBase64(agencyCUIT, details);

    return {
      success: true,
      message: "Factura creada exitosamente.",
      details,
      qrBase64,
    };
  } catch (err) {
    console.error("[createVoucherService] Error", getAfipErrorDetails(err));
    return { success: false, message: (err as Error).message };
  }
}
