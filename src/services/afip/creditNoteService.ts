// src/services/afip/creditNoteService.ts
import { Prisma } from "@prisma/client";
import qrcode from "qrcode";
import {
  getAfipIssuanceSession,
  type AfipIssuanceSession,
  type AfipIssuerIdentity,
  type AfipClient,
} from "@/services/afip/afipConfig";
import { resolveSalesPoint } from "@/services/afip/salesPoints";
import { arcaRequest, ArcaConnectionError } from "@/services/afip/arcaRequest";
import prisma from "@/lib/prisma";
import {
  isDateKey,
  todayDateKeyInBuenosAires,
  toDateKeyInBuenosAires,
} from "@/lib/buenosAiresDate";

export interface IVAEntry {
  Id: number; // 5 = 21%, 4 = 10.5%
  BaseImp: number;
  Importe: number;
}

export interface ServiceDetail {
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
}

export type CreditNoteVoucherContext = AfipIssuanceSession & {
  salesPoint: number;
};

export async function getCreditNoteVoucherContext(
  agencyId: number,
): Promise<CreditNoteVoucherContext> {
  const session = await getAfipIssuanceSession(agencyId);
  const status = await arcaRequest(session.client.ElectronicBilling.getServerStatus(), "prepare");
  if (
    status.AppServer !== "OK" ||
    status.DbServer !== "OK" ||
    status.AuthServer !== "OK"
  ) {
    throw new Error("ARCA no está disponible.");
  }
  const pref = await prisma.agencyArcaConfig.findUnique({
    where: { agencyId },
    select: { selectedSalesPoint: true },
  });
  const salesPoint = await resolveSalesPoint(
    session.client,
    pref?.selectedSalesPoint ?? null,
  );
  return { ...session, salesPoint };
}

type CotizResp = { ResultGet?: { MonCotiz?: string } };

const round2 = (value: number): number => Number(value.toFixed(2));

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

function isWeekend(date: Date): boolean {
  const d = date.getDay();
  return d === 0 || d === 6;
}

/** Busca cotización hacia atrás hasta 5 días hábiles, segura para TS */
async function getValidExchangeRate(
  client: AfipClient,
  currency: string,
  startDate: Date,
  environment: AfipIssuerIdentity["environment"],
): Promise<number> {
  const date = new Date(startDate);

  for (let i = 0; i < 5; i++) {
    if (isWeekend(date)) {
      date.setDate(date.getDate() - 1);
      continue;
    }
    const formatted = (toDateKeyInBuenosAires(date) ?? "").replace(/-/g, "");
    try {
      const resp = (await arcaRequest(
        client.ElectronicBilling.executeRequest(
          "FEParamGetCotizacion",
          { MonId: currency, FchCotiz: formatted },
        ),
        "prepare",
      )) as CotizResp;

      const mon = resp?.ResultGet?.MonCotiz;
      const rate = mon != null ? Number(mon) : NaN;

      if (Number.isFinite(rate) && rate > 0) return rate;
    } catch (error) {
      if (error instanceof ArcaConnectionError) throw error;
      // ignoramos y retrocedemos un día
    }
    date.setDate(date.getDate() - 1);
  }

  if (environment === "testing") return 1;
  throw new Error("No se pudo obtener cotización");
}

/** Prepare the exact voucher that will be reserved before authorization. */
export async function prepareCreditNoteVoucher(
  { client: afipClient, salesPoint: ptoVta, issuer }: CreditNoteVoucherContext,
  tipoNota: 3 | 8,
  receptorDocNumber: string,
  receptorDocTipo: number,
  serviceDetails: ServiceDetail[],
  currency: string,
  exchangeRateManual: number | undefined,
  invoiceDate: string | undefined,
  cbtesAsoc: Array<{ Tipo: number; PtoVta: number; Nro: number }>,
  serviceDates: Array<{ id_service: number; from: string; to: string }>,
): Promise<Prisma.JsonObject> {
  // ===== 2) Totales y ajustes =====
  const saleTotal = serviceDetails.reduce((sum, s) => sum + s.sale_price, 0);
  const interestBase = serviceDetails.reduce(
    (sum, s) => sum + (s.taxableCardInterest ?? 0),
    0,
  );
  const interestVat = serviceDetails.reduce(
    (sum, s) => sum + (s.vatOnCardInterest ?? 0),
    0,
  );
  const adjustedTotal = parseFloat(
    (saleTotal + interestBase + interestVat).toFixed(2),
  );

  // ===== 3) Líneas IVA =====
  const base21 = serviceDetails.reduce(
    (sum, s) => sum + s.taxableBase21 + s.commission21,
    0,
  );
  const imp21 = serviceDetails.reduce(
    (sum, s) => sum + s.tax_21 + s.vatOnCommission21,
    0,
  );
  const base10 = serviceDetails.reduce(
    (sum, s) => sum + (s.taxableBase10_5 ?? 0) + (s.commission10_5 ?? 0),
    0,
  );
  const imp10 = serviceDetails.reduce(
    (sum, s) => sum + (s.tax_105 ?? 0) + (s.vatOnCommission10_5 ?? 0),
    0,
  );
  const noGravadoExplicito = round2(
    serviceDetails.reduce((sum, s) => sum + Number(s.nonComputable ?? 0), 0),
  );
  const exentoExplicito = round2(
    serviceDetails.reduce((sum, s) => sum + Number(s.exempt ?? 0), 0),
  );

  const ivaEntries: IVAEntry[] = [];
  if (base21 || imp21)
    ivaEntries.push({
      Id: 5,
      BaseImp: +base21.toFixed(2),
      Importe: +imp21.toFixed(2),
    });
  if (base10 || imp10)
    ivaEntries.push({
      Id: 4,
      BaseImp: +base10.toFixed(2),
      Importe: +imp10.toFixed(2),
    });
  // Intereses con IVA 21% (si correspondiera)
  if (interestBase || interestVat)
    ivaEntries.push({
      Id: 5,
      BaseImp: +interestBase.toFixed(2),
      Importe: +interestVat.toFixed(2),
    });
  // Fusionar por Id
  const merged: Record<number, IVAEntry> = {};
  ivaEntries.forEach((e) => {
    if (!merged[e.Id]) merged[e.Id] = { ...e };
    else {
      merged[e.Id].BaseImp += e.BaseImp;
      merged[e.Id].Importe += e.Importe;
    }
  });
  let mergedIva = Object.values(merged).map((e) => ({
    Id: e.Id,
    BaseImp: parseFloat(e.BaseImp.toFixed(2)),
    Importe: parseFloat(e.Importe.toFixed(2)),
  }));

  const { taxableEntries, zeroVatBase } = splitZeroVatEntries(mergedIva);
  mergedIva = taxableEntries;

  const totalIVAraw = mergedIva.reduce((sum, e) => sum + e.Importe, 0);
  const totalIVA = parseFloat(totalIVAraw.toFixed(2));
  const netoGravado = parseFloat(
    mergedIva.reduce((sum, e) => sum + e.BaseImp, 0).toFixed(2),
  );
  const netoCalculado = parseFloat((adjustedTotal - totalIVA).toFixed(2));
  const conceptosNoGravados = parseFloat(
    (
      netoCalculado -
      netoGravado -
      noGravadoExplicito -
      exentoExplicito -
      zeroVatBase
    ).toFixed(2),
  );
  if (conceptosNoGravados < -0.01) {
    throw new Error(
      "El neto gravado supera el neto total calculado. Revisá el desglose fiscal.",
    );
  }
  const impTotConc = noGravadoExplicito;
  const impOpEx = round2(
    exentoExplicito +
      zeroVatBase +
      (conceptosNoGravados > 0 ? conceptosNoGravados : 0),
  );
  const neto = netoGravado;

  const lastRaw = await arcaRequest(
    afipClient.ElectronicBilling.getLastVoucher(ptoVta, tipoNota),
    "prepare",
  );
  const last = Number(lastRaw);
  if (lastRaw == null || !Number.isInteger(last) || last < 0) {
    throw new Error("No se pudo obtener el ultimo comprobante.");
  }
  const next = last + 1;
  if (next > 99999999) {
    throw new Error(
      "El numero de comprobante supera el maximo permitido. Crea un nuevo punto de venta.",
    );
  }

  const needsLastDate = last > 0 && !invoiceDate;
  const lastInfo = needsLastDate
    ? await arcaRequest(afipClient.ElectronicBilling.getVoucherInfo(last, ptoVta, tipoNota), "prepare")
    : null;
  if (needsLastDate && !lastInfo?.CbteFch) {
    throw new Error("ARCA no devolvió la fecha del último comprobante.");
  }
  const lastDate = lastInfo ? Number(lastInfo.CbteFch) : null;
  const todayStr = todayDateKeyInBuenosAires().replace(/-/g, "");

  const cbteFch = invoiceDate
    ? Number(invoiceDate.replace(/-/g, ""))
    : lastDate && Number(todayStr) < lastDate
      ? lastDate
      : Number(todayStr);

  // ===== 7) Moneda / Cotización =====
  const condId = tipoNota === 8 ? 5 : 1; // B -> consumidor final (5), A -> responsable inscripto (1)
  const cotiz =
    currency === "PES"
      ? 1
      : (exchangeRateManual ??
        (await getValidExchangeRate(
          afipClient,
          currency,
          new Date(Date.now() - 86400000),
          issuer.environment,
        )));

  // ===== 8) Fechas de servicio (NC de servicios) =====
  const parseYmd = (s: string) => Number(s.replace(/-/g, ""));
  let FchServDesde: number | undefined;
  let FchServHasta: number | undefined;

  if (serviceDates && serviceDates.length) {
    const allFrom = serviceDates.map((sd) => parseYmd(sd.from));
    const allTo = serviceDates.map((sd) => parseYmd(sd.to));
    FchServDesde = Math.min(...allFrom);
    FchServHasta = Math.max(...allTo);
  }

  const FchVtoPago = cbteFch;
  const hasServiceDates = FchServDesde != null && FchServHasta != null;
  const concepto = hasServiceDates ? 2 : 1;

  // ===== 9) Payload de AFIP =====
  return {
    CantReg: 1,
    PtoVta: ptoVta,
    CbteTipo: tipoNota,
    Concepto: concepto,
    DocTipo: receptorDocTipo,
    DocNro: Number(receptorDocNumber),
    CbteDesde: next,
    CbteHasta: next,
    CbteFch: cbteFch,

    ...(hasServiceDates && {
      FchServDesde,
      FchServHasta,
      FchVtoPago,
    }),

    CbtesAsoc: cbtesAsoc,
    ImpTotal: adjustedTotal,
    ImpTotConc: impTotConc,
    ImpOpEx: impOpEx,
    ImpNeto: neto,
    ImpIVA: totalIVA,
    ImpTrib: 0,
    MonId: currency,
    MonCotiz: cotiz,
    ...(totalIVA > 0 && mergedIva.length > 0
      ? { Iva: mergedIva as unknown as Prisma.JsonArray }
      : {}),
    CondicionIVAReceptorId: condId,
  };
}

export class CreditNoteRecoveryError extends Error {}

function entries(value: unknown, wrapper: string): unknown[] {
  if (value && typeof value === "object" && wrapper in value) {
    value = (value as Record<string, unknown>)[wrapper];
  }
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function sameNumber(left: unknown, right: unknown, decimals = 0): boolean {
  const number = (value: unknown) =>
    typeof value === "number" || (typeof value === "string" && value.trim())
      ? Number(value)
      : NaN;
  const a = number(left);
  const b = number(right);
  return (
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    (decimals === 0 ? a === b : a.toFixed(decimals) === b.toFixed(decimals))
  );
}

export function matchesPreparedCreditNote(
  expected: Prisma.JsonObject,
  actual: Record<string, unknown>,
  issuer: AfipIssuerIdentity,
): boolean {
  const identityFields = [
    "PtoVta",
    "CbteTipo",
    "CbteDesde",
    "CbteHasta",
    "Concepto",
    "DocTipo",
    "DocNro",
    "CbteFch",
  ];
  const amountFields = [
    "ImpTotal",
    "ImpTotConc",
    "ImpNeto",
    "ImpOpEx",
    "ImpIVA",
    "ImpTrib",
  ];
  const dates = ["FchServDesde", "FchServHasta", "FchVtoPago"];
  if (
    (actual.Cuit != null && !sameNumber(issuer.cuit, actual.Cuit)) ||
    !identityFields.every((field) =>
      sameNumber(expected[field], actual[field]),
    ) ||
    !amountFields.every((field) =>
      sameNumber(expected[field], actual[field], 2),
    ) ||
    !dates.every((field) =>
      expected[field] == null
        ? actual[field] == null ||
          actual[field] === "" ||
          sameNumber(0, actual[field])
        : sameNumber(expected[field], actual[field]),
    ) ||
    String(expected.MonId).toUpperCase() !==
      String(actual.MonId).trim().toUpperCase() ||
    !sameNumber(expected.MonCotiz, actual.MonCotiz, 6) ||
    (actual.CondicionIVAReceptorId != null &&
      !sameNumber(
        expected.CondicionIVAReceptorId,
        actual.CondicionIVAReceptorId,
      ))
  )
    return false;

  const [source] = entries(expected.CbtesAsoc, "CbteAsoc") as Record<
    string,
    unknown
  >[];
  const associated = entries(actual.CbtesAsoc, "CbteAsoc") as Record<
    string,
    unknown
  >[];
  if (
    !source ||
    associated.length !== 1 ||
    !associated[0] ||
    !["Tipo", "PtoVta", "Nro"].every((field) =>
      sameNumber(source[field], associated[0][field]),
    ) ||
    (associated[0].Cuit != null &&
      associated[0].Cuit !== "" &&
      !sameNumber(0, associated[0].Cuit) &&
      !sameNumber(issuer.cuit, associated[0].Cuit))
  )
    return false;

  const taxes = entries(expected.Iva, "AlicIva") as Record<string, unknown>[];
  const returnedTaxes = entries(actual.Iva, "AlicIva") as Record<
    string,
    unknown
  >[];
  return (
    taxes.length === returnedTaxes.length &&
    taxes.every((tax) =>
      returnedTaxes.some(
        (returned) =>
          returned &&
          sameNumber(tax.Id, returned.Id) &&
          sameNumber(tax.BaseImp, returned.BaseImp, 2) &&
          sameNumber(tax.Importe, returned.Importe, 2),
      ),
    )
  );
}

function creditNoteAuthorization(caeValue: unknown, expiryValue: unknown) {
  const CAE = String(caeValue ?? "").trim();
  const CAEFchVto = String(expiryValue ?? "")
    .trim()
    .replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  if (!/^\d{14}$/.test(CAE) || /^0+$/.test(CAE) || !isDateKey(CAEFchVto)) {
    throw new CreditNoteRecoveryError(
      "ARCA no confirmó un CAE y vencimiento válidos.",
    );
  }
  return { CAE, CAEFchVto };
}

async function lookupCreditNote(
  session: AfipIssuanceSession,
  voucher: Prisma.JsonObject,
) {
  const result = (await session.client.ElectronicBilling.getVoucherInfo(
    Number(voucher.CbteDesde),
    Number(voucher.PtoVta),
    Number(voucher.CbteTipo),
  )) as Record<string, unknown> | null;
  if (result === null) return null; // The SDK only returns null for WSFE error 602.
  if (
    !result ||
    !matchesPreparedCreditNote(voucher, result, session.issuer) ||
    (result.Resultado != null && result.Resultado !== "A") ||
    (result.EmisionTipo != null && result.EmisionTipo !== "CAE")
  ) {
    throw new CreditNoteRecoveryError(
      "ARCA devolvió un comprobante que difiere del intento guardado. La serie queda reservada para revisión.",
    );
  }
  return creditNoteAuthorization(
    result.CodAutorizacion ?? result.CAE ?? result.CodAut,
    result.FchVto ?? result.CAEFchVto ?? result.FchVtoCAE,
  );
}

async function checkLastBeforeReservedNumber(
  session: AfipIssuanceSession,
  voucher: Prisma.JsonObject,
) {
  const last = await session.client.ElectronicBilling.getLastVoucher(
    Number(voucher.PtoVta),
    Number(voucher.CbteTipo),
  );
  if (!sameNumber(last, Number(voucher.CbteDesde) - 1)) {
    throw new CreditNoteRecoveryError(
      "ARCA no confirma que el número reservado siga disponible. Volvé a recuperar este intento más tarde.",
    );
  }
}

type CreditNoteProviderResult =
  | { authorization: ReturnType<typeof creditNoteAuthorization> }
  | { rejected: string };

/** Only resend an identical voucher after exact lookup and series confirmation. */
export async function settlePreparedCreditNote(
  agencyId: number,
  issuer: AfipIssuerIdentity,
  voucher: Prisma.JsonObject,
  options: {
    session?: AfipIssuanceSession;
    initialSubmission?: boolean;
    beforeResend?: () => Promise<void>;
  } = {},
): Promise<CreditNoteProviderResult> {
  const session = options.session ?? (await getAfipIssuanceSession(agencyId));
  if (
    session.issuer.cuit !== issuer.cuit ||
    session.issuer.environment !== issuer.environment
  ) {
    throw new CreditNoteRecoveryError(
      "La conexión de ARCA cambió. Restablecé el CUIT y ambiente del intento para recuperar la nota.",
    );
  }
  const existing = await lookupCreditNote(session, voucher);
  if (existing) return { authorization: existing };
  // The first preparation already obtained last+1 under the same series reservation.
  if (!options.initialSubmission) {
    await checkLastBeforeReservedNumber(session, voucher);
    await options.beforeResend?.();
  }

  const raw = (await arcaRequest(session.submitCreditNote(voucher), "pending")) as {
    FECAESolicitarResult?: {
      FeCabResp?: Record<string, unknown>;
      FeDetResp?: { FECAEDetResponse?: unknown };
    };
  };
  const result = raw?.FECAESolicitarResult;
  const header = result?.FeCabResp;
  const details = result?.FeDetResp?.FECAEDetResponse;
  const [detail, unexpected] = (
    Array.isArray(details) ? details : [details]
  ) as Record<string, unknown>[];
  if (
    !header ||
    !detail ||
    unexpected ||
    !sameNumber(header.Cuit, issuer.cuit) ||
    !sameNumber(header.CantReg, 1) ||
    !sameNumber(header.PtoVta, voucher.PtoVta) ||
    !sameNumber(header.CbteTipo, voucher.CbteTipo) ||
    !sameNumber(detail.CbteDesde, voucher.CbteDesde) ||
    !sameNumber(detail.CbteHasta, voucher.CbteHasta)
  ) {
    throw new CreditNoteRecoveryError(
      "ARCA no devolvió un resultado inequívoco para el comprobante reservado.",
    );
  }
  if (header.Resultado === "A" && detail.Resultado === "A") {
    if (header.Reproceso === "N") {
      return {
        authorization: creditNoteAuthorization(detail.CAE, detail.CAEFchVto),
      };
    }
    const reprocessed = await lookupCreditNote(session, voucher);
    if (reprocessed) return { authorization: reprocessed };
    throw new CreditNoteRecoveryError(
      "ARCA aún no confirma el comprobante reprocesado.",
    );
  }
  if (
    header.Resultado === "R" &&
    detail.Resultado === "R" &&
    /^0*$/.test(String(detail.CAE ?? "").trim())
  ) {
    const authorized = await lookupCreditNote(session, voucher);
    if (authorized) return { authorization: authorized };
    await checkLastBeforeReservedNumber(session, voucher);
    const observations = entries(detail.Observaciones, "Obs") as {
      Msg?: string;
    }[];
    return {
      rejected:
        observations
          .map((item) => item?.Msg)
          .filter(Boolean)
          .join(". ") || "ARCA rechazó la solicitud.",
    };
  }
  throw new CreditNoteRecoveryError(
    "ARCA no confirmó la autorización o el rechazo del comprobante.",
  );
}

export function creditNoteQr(
  issuer: AfipIssuerIdentity,
  details: Prisma.JsonObject,
) {
  const payload = {
    ver: 1,
    fecha: String(details.CbteFch).replace(
      /^(\d{4})(\d{2})(\d{2})$/,
      "$1-$2-$3",
    ),
    cuit: Number(issuer.cuit),
    ptoVta: details.PtoVta,
    tipoCmp: details.CbteTipo,
    nroCmp: details.CbteDesde,
    importe: details.ImpTotal,
    moneda: details.MonId,
    ctz: details.MonCotiz,
    tipoDocRec: details.DocTipo,
    nroDocRec: details.DocNro,
    tipoCodAut: "E",
    codAut: Number(details.CAE),
  };
  return qrcode.toDataURL(
    `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(payload)).toString("base64")}`,
  );
}
