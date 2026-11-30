// src/services/creditNotes.ts
import { randomUUID } from "node:crypto";
import prisma from "@/lib/prisma";
import { getNextAgencyCounter } from "@/lib/agencyCounters";
import { decodePublicId, encodePublicId } from "@/lib/publicIds";
import {
  Prisma,
  type CreditNote,
  type CreditNoteIssuanceAttempt,
  type CreditNoteItem,
} from "@prisma/client";
import {
  CreditNoteRecoveryError,
  creditNoteQr,
  getCreditNoteVoucherContext,
  prepareCreditNoteVoucher,
  settlePreparedCreditNote,
  type ServiceDetail,
} from "@/services/afip/creditNoteService";
import {
  getAfipIssuanceSession,
  type AfipIssuanceSession,
  type AfipIssuerIdentity,
} from "@/services/afip/afipConfig";
import { buildInvoiceAttemptHash } from "@/services/invoiceIssuanceAttempts";
import { parseDateInputInBuenosAires } from "@/lib/buenosAiresDate";
import { refreshIssuerRegime } from "@/services/arca/regimeMonitor";
import {
  computeManualTotals,
  type ManualTotalsInput,
} from "@/services/afip/manualTotals";
import { logArca } from "@/services/arca/logger";

export type CreditNoteWithItems = CreditNote & {
  items: CreditNoteItem[];
};

const creditNoteItems = { items: { orderBy: { id: "asc" } } } as const;

export function creditNotePublicId(
  note: Pick<CreditNote, "public_id" | "id_agency" | "agency_credit_note_id">,
) {
  const saved = note.public_id && decodePublicId(note.public_id);
  if (
    saved &&
    saved.t === "credit_note" &&
    saved.a === note.id_agency &&
    saved.i === note.agency_credit_note_id
  ) {
    return note.public_id;
  }
  return encodePublicId({
    t: "credit_note",
    a: note.id_agency,
    i: note.agency_credit_note_id,
  });
}

export interface CreditNoteRequest {
  invoiceId: number;
  tipoNota: 3 | 8;
  exchangeRate?: number;
  invoiceDate?: string;
  manualTotals?: ManualTotalsInput;
  idempotencyKey?: string;
}

type CreditNoteScope = { agencyId: number; groupId?: number };

type ServiceDate = { id_service: number; from: string; to: string };

type PreparedCreditNote = {
  voucher: Prisma.JsonObject;
  recipient: string;
  items: ReturnType<typeof describeCreditNote>["items"];
  serviceDates: ServiceDate[];
};

export class CreditNoteRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly canStartAgain = false,
  ) {
    super(message);
  }
}

interface InvoicePayload extends Prisma.JsonObject {
  // payload extra que guardamos en la factura original
  serviceDates?: Array<{ id_service: number; from: string; to: string }>;
  voucherData?: Prisma.JsonObject;
  description21?: string[];
  description10_5?: string[];
  descriptionNonComputable?: string[];
  manualTotals?: ManualTotalsInput;
}

/** Lista todas las NC de una factura */
export async function listCreditNotes(
  invoiceId: number,
): Promise<CreditNoteWithItems[]> {
  return prisma.creditNote.findMany({
    where: { invoiceId },
    include: creditNoteItems,
  });
}

function describeCreditNote(
  orig: { payloadAfip: Prisma.JsonValue; currency: string },
  data: CreditNoteRequest,
) {
  const { manualTotals } = data;
  // 2) Extraer datos guardados en el payload
  const payload = orig.payloadAfip as InvoicePayload;
  const storedManualTotals = payload.manualTotals;

  // En facturas nuevas, guardamos voucherData adentro; en otras puede estar plano.
  const voucherData = (payload.voucherData || payload) as Prisma.JsonObject;

  // Fechas de servicio (si las guardaste al emitir la factura)
  const serviceDates =
    (payload.serviceDates as Array<{
      id_service: number;
      from: string;
      to: string;
    }>) || [];

  // Descripciones (opcionales; sólo para guardar en ítems locales)
  const desc21 = (payload.description21 as string[]) || [];
  const desc10 = (payload.description10_5 as string[]) || [];
  const desc0 = (payload.descriptionNonComputable as string[]) || [];

  // 3) Comprobante asociado (la factura original)
  const originalPtoVta = Number(voucherData.PtoVta);
  const originalCbteTipo = Number(voucherData.CbteTipo);
  const originalNumero = Number(voucherData.CbteDesde); // (desde = hasta en nuestras emisiones)
  const cbtesAsoc = [
    { Tipo: originalCbteTipo, PtoVta: originalPtoVta, Nro: originalNumero },
  ];
  if (
    ![originalCbteTipo, originalPtoVta, originalNumero].every(
      (value) => Number.isInteger(value) && value > 0,
    )
  ) {
    throw new CreditNoteRequestError(
      "La factura original no tiene una identidad fiscal válida.",
      400,
      "CREDIT_NOTE_SOURCE_INVALID",
    );
  }

  // 4) Documento receptor (tipo/numero) tomado de la factura original
  const receptorDocTipo = Number(voucherData.DocTipo || 0) || 0; // 80 CUIT / 96 DNI
  const receptorDocNumber = String(
    (voucherData.DocNro as number | string) ?? "",
  );

  // 5) Reconstruir el desglose de IVA desde la factura original
  //    voucherData.Iva es un array de { Id, BaseImp, Importe }
  let ivaLines =
    (voucherData.Iva as
      | Array<{ Id: number; BaseImp: number; Importe: number }>
      | undefined) || [];

  if (manualTotals) {
    const manual = computeManualTotals(manualTotals);
    if (!manual.ok) {
      throw new CreditNoteRequestError(
        manual.error,
        400,
        "CREDIT_NOTE_TOTALS_INVALID",
      );
    }
    ivaLines = manual.result.ivaEntries;
  } else if (storedManualTotals) {
    const manual = computeManualTotals(storedManualTotals);
    if (manual.ok) {
      ivaLines = manual.result.ivaEntries;
    }
  }

  // Mapear cada alícuota a un "serviceDetail" compatible con createCreditNoteVoucher.
  // No necesitamos separar intereses vs base: el servicio hace merge por Id.
  const serviceDetails: ServiceDetail[] = ivaLines.map((iva) => {
    const base = Number(iva.BaseImp || 0);
    const imp = Number(iva.Importe || 0);

    const is21 = iva.Id === 5;
    const is10 = iva.Id === 4;
    const isEx = iva.Id === 3;
    const zeroVatLegacy = !isEx && base > 0 && Math.abs(imp) <= 0.01;

    return {
      sale_price: +(base + imp).toFixed(2),

      taxableBase21: is21 && !zeroVatLegacy ? base : 0,
      commission21: 0,
      tax_21: is21 && !zeroVatLegacy ? imp : 0,
      vatOnCommission21: 0,

      taxableBase10_5: is10 && !zeroVatLegacy ? base : 0,
      commission10_5: 0,
      tax_105: is10 && !zeroVatLegacy ? imp : 0,
      vatOnCommission10_5: 0,

      taxableCardInterest: 0,
      vatOnCardInterest: 0,

      nonComputable: 0,
      exempt: isEx || zeroVatLegacy ? base : 0,
    };
  });

  const voucherNoGravado = Number(voucherData.ImpTotConc || 0);
  const voucherExento = Number(voucherData.ImpOpEx || 0);

  if (voucherNoGravado > 0) {
    serviceDetails.push({
      sale_price: Number(voucherNoGravado.toFixed(2)),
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
      nonComputable: Number(voucherNoGravado.toFixed(2)),
      exempt: 0,
    });
  }

  if (voucherExento > 0) {
    serviceDetails.push({
      sale_price: Number(voucherExento.toFixed(2)),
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
      exempt: Number(voucherExento.toFixed(2)),
    });
  }

  // 6) Moneda de la factura original (en nuestras facturas guardamos MonId/afipCurrency: "PES"/"DOL")
  //    Si no existiera en voucherData, tomamos orig.currency (que ya guardamos como afipCurrency).
  const afipCurrency =
    (voucherData.MonId as string) || (orig.currency as string) || "PES";

  // 8) Preparar descripciones para los ítems locales (no afectan AFIP)
  //    Usamos el mismo orden que en ivaLines para asignar textos referenciales.
  const itemDescriptions: string[] = ivaLines.map((iva) => {
    if (iva.Id === 5) return desc21[0] || "IVA 21%";
    if (iva.Id === 4) return desc10[0] || "IVA 10.5%";
    return desc0[0] || "Exento";
  });
  if (voucherNoGravado > 0) {
    itemDescriptions.push(desc0[0] || "No gravado");
  }
  if (voucherExento > 0) {
    itemDescriptions.push(desc0[0] || "Exento");
  }

  const items = serviceDetails.map((detail, index) => ({
    description: itemDescriptions[index] || "Ajuste",
    sale_price: detail.sale_price,
    taxableBase21: detail.taxableBase21,
    commission21: detail.commission21,
    tax_21: detail.tax_21,
    vatOnCommission21: detail.vatOnCommission21,
    taxableBase10_5: detail.taxableBase10_5,
    commission10_5: detail.commission10_5,
    tax_105: detail.tax_105,
    vatOnCommission10_5: detail.vatOnCommission10_5,
    taxableCardInterest: detail.taxableCardInterest,
    vatOnCardInterest: detail.vatOnCardInterest,
  }));
  return {
    serviceDetails,
    items,
    serviceDates,
    cbtesAsoc,
    receptorDocNumber,
    receptorDocTipo,
    afipCurrency,
  };
}

const pendingError = () =>
  new CreditNoteRequestError(
    "La emisión quedó pendiente de confirmación. Recuperá este intento antes de emitir otra nota.",
    409,
    "CREDIT_NOTE_RECOVERY_PENDING",
  );

const seriesError = () =>
  new CreditNoteRequestError(
    "Hay una nota de crédito en curso en esta factura o serie fiscal. Recuperá el intento pendiente antes de iniciar otro.",
    409,
    "CREDIT_NOTE_SERIES_PENDING",
  );

async function checkIssuerForNewCreditNote(
  db: Pick<Prisma.TransactionClient, "agencyArcaConfig">,
  agencyId: number,
) {
  const issuer = await db.agencyArcaConfig.findUnique({
    where: { agencyId },
    select: {
      status: true,
      taxRegime: true,
      observedTaxRegime: true,
      taxRegimeCheckedAt: true,
      authorizedServices: true,
    },
  });
  const stale =
    issuer?.authorizedServices.includes("ws_sr_constancia_inscripcion") &&
    (!issuer.taxRegimeCheckedAt ||
      Date.now() - issuer.taxRegimeCheckedAt.getTime() >= 24 * 60 * 60 * 1000);
  if (
    issuer?.status === "disconnected" ||
    issuer?.status === "error" ||
    stale ||
    issuer?.taxRegime === "mono" ||
    (issuer?.taxRegime &&
      issuer.observedTaxRegime &&
      issuer.taxRegime !== issuer.observedTaxRegime)
  ) {
    throw new CreditNoteRequestError(
      "El régimen fiscal actual no permite emitir esta nota de crédito automáticamente. Revisá la conexión ARCA o solicitá asistencia para corregir el comprobante histórico.",
      409,
      "CREDIT_NOTE_ISSUER_UNAVAILABLE",
    );
  }
}

async function lockCreditNoteAttempt(tx: Prisma.TransactionClient, id: number) {
  await tx.$queryRaw`SELECT "id" FROM "CreditNoteIssuanceAttempt" WHERE "id" = ${id} FOR UPDATE`;
  return tx.creditNoteIssuanceAttempt.findUniqueOrThrow({ where: { id } });
}

async function persistAuthorizedCreditNote(
  tx: Prisma.TransactionClient,
  attempt: CreditNoteIssuanceAttempt,
  prepared: PreparedCreditNote,
  issuer: AfipIssuerIdentity,
  authorization: { CAE: string; CAEFchVto: string },
): Promise<CreditNoteWithItems> {
  const { voucher, recipient, items, serviceDates } = prepared;
  const details = { ...voucher, ...authorization };
  const qrBase64 = await creditNoteQr(issuer, details);
  const ptoVta = Number(voucher.PtoVta);
  const cbteTipo = Number(voucher.CbteTipo);
  const creditNumber = String(voucher.CbteDesde);
  const issueDateKey = String(voucher.CbteFch).replace(
    /^(\d{4})(\d{2})(\d{2})$/,
    "$1-$2-$3",
  );
  const issueDate = parseDateInputInBuenosAires(issueDateKey);
  if (!issueDate) throw pendingError();

  const fiscalLog = {
    agencyId: attempt.id_agency,
    invoiceId: attempt.invoice_id,
    salesPoint: ptoVta,
    voucherType: cbteTipo,
    voucherNumber: creditNumber,
  };
  logArca("info", "Credit note authorized", {
    ...fiscalLog,
    cae: authorization.CAE,
  });

  try {
    const agencyCreditNoteId = await getNextAgencyCounter(
      tx,
      attempt.id_agency,
      "credit_note",
    );
    const created = await tx.creditNote.create({
      data: {
        agency_credit_note_id: agencyCreditNoteId,
        public_id: encodePublicId({
          t: "credit_note",
          a: attempt.id_agency,
          i: agencyCreditNoteId,
        }),
        id_agency: attempt.id_agency,
        invoiceId: attempt.invoice_id,
        credit_number: creditNumber,
        pto_vta: ptoVta,
        cbte_tipo: cbteTipo,
        issue_date: issueDate,
        total_amount: Number(voucher.ImpTotal),
        currency: String(voucher.MonId),
        status: "Autorizada",
        type: cbteTipo === 3 ? "Nota A" : "Nota B",
        recipient,
        payloadAfip: {
          ...details,
          qrBase64,
          issuerCuit: issuer.cuit,
          serviceDates,
        },
        items: { create: items },
      },
      include: creditNoteItems,
    });
    await tx.creditNoteIssuanceAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "PERSISTED",
        credit_note_id: created.id_credit_note,
        active_series: null,
        active_invoice_id: null,
        // The authorized note now holds the fiscal snapshot.
        prepared_payload: Prisma.DbNull,
      },
    });
    return created;
  } catch (error) {
    logArca("error", "Credit note local persistence failed", {
      ...fiscalLog,
      message: error instanceof Error ? error.message : String(error),
    });
    throw pendingError();
  }
}

function failedAttemptError() {
  return new CreditNoteRequestError(
    "El intento terminó sin una nota autorizada. Podés iniciar una nueva solicitud.",
    409,
    "CREDIT_NOTE_NOT_SENT",
    true,
  );
}

async function continueCreditNoteAttempt(
  attempt: CreditNoteIssuanceAttempt,
  initialSession?: AfipIssuanceSession,
): Promise<CreditNoteWithItems> {
  if (attempt.status === "FAILED") throw failedAttemptError();
  if (attempt.credit_note_id != null) {
    return prisma.creditNote.findUniqueOrThrow({
      where: { id_credit_note: attempt.credit_note_id },
      include: creditNoteItems,
    });
  }

  try {
    // The fiscal lookup must also work with the production pool limited to one connection.
    const session =
      initialSession ?? (await getAfipIssuanceSession(attempt.id_agency));
    const result = await prisma.$transaction(
      async (tx) => {
        const lockKey = `credit-note-attempt:${attempt.id}`;
        const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${lockKey}, 0)) AS locked
      `;
        if (!lock?.locked) throw pendingError();
        const current = await lockCreditNoteAttempt(tx, attempt.id);
        if (current.status === "FAILED") throw failedAttemptError();
        if (current.credit_note_id != null) {
          return {
            note: await tx.creditNote.findUniqueOrThrow({
              where: { id_credit_note: current.credit_note_id },
              include: creditNoteItems,
            }),
          };
        }
        if (
          current.status !== "PROCESSING" ||
          !current.prepared_payload ||
          !current.issuer_cuit ||
          (current.issuer_environment !== "production" &&
            current.issuer_environment !== "testing")
        )
          throw pendingError();

        const issuer = {
          cuit: current.issuer_cuit,
          environment: current.issuer_environment,
        } as const;
        const prepared =
          current.prepared_payload as unknown as PreparedCreditNote;
        const result = await settlePreparedCreditNote(
          current.id_agency,
          issuer,
          prepared.voucher,
          {
            session,
            initialSubmission: initialSession != null,
            beforeResend: () =>
              checkIssuerForNewCreditNote(tx, current.id_agency),
          },
        );
        if ("rejected" in result) {
          await tx.creditNoteIssuanceAttempt.update({
            where: { id: current.id },
            data: {
              status: "FAILED",
              active_series: null,
              active_invoice_id: null,
              prepared_payload: Prisma.DbNull,
            },
          });
          return result;
        }
        return {
          note: await persistAuthorizedCreditNote(
            tx,
            current,
            prepared,
            issuer,
            result.authorization,
          ),
        };
      },
      { timeout: 50_000 },
    );
    if ("rejected" in result) {
      throw new CreditNoteRequestError(
        result.rejected,
        400,
        "CREDIT_NOTE_REJECTED",
        true,
      );
    }
    logArca("info", "Credit note persisted", {
      agencyId: attempt.id_agency,
      invoiceId: attempt.invoice_id,
      creditNoteId: result.note.id_credit_note,
    });
    return result.note;
  } catch (error) {
    if (error instanceof CreditNoteRequestError) {
      if (error.code === "CREDIT_NOTE_ISSUER_UNAVAILABLE") {
        await refreshIssuerRegime(attempt.id_agency).catch(() => undefined);
      }
      throw error;
    }
    if (error instanceof CreditNoteRecoveryError) {
      throw new CreditNoteRequestError(
        error.message,
        409,
        "CREDIT_NOTE_RECOVERY_PENDING",
      );
    }
    logArca("warn", "Credit note authorization requires recovery", {
      agencyId: attempt.id_agency,
      invoiceId: attempt.invoice_id,
      attemptId: attempt.id,
    });
    throw pendingError();
  }
}

/** Keep every credit-note writer on the same reservation before any WSFE write. */
export async function createCreditNote(
  data: CreditNoteRequest,
  scope: CreditNoteScope,
) {
  const { agencyId, groupId } = scope;
  const {
    invoiceId,
    tipoNota,
    exchangeRate,
    invoiceDate,
    manualTotals,
    idempotencyKey,
  } = data;
  const invoice = await prisma.invoice.findFirst({
    where: {
      id_invoice: invoiceId,
      id_agency: agencyId,
      travel_group_id: groupId ?? null,
    },
    select: { payloadAfip: true, currency: true, recipient: true },
  });
  if (!invoice) {
    throw new CreditNoteRequestError(
      groupId != null
        ? "La factura no pertenece a esta grupal."
        : "La factura no pertenece a tu agencia.",
      groupId != null ? 404 : 403,
      groupId != null
        ? "GROUP_FINANCE_INVOICE_NOT_FOUND"
        : "CREDIT_NOTE_INVOICE_NOT_FOUND",
    );
  }
  if (groupId != null && !idempotencyKey) {
    throw new CreditNoteRequestError(
      "Para emitir o recuperar una nota de Grupales enviá idempotencyKey. Volvé a abrir Facturación en la grupal para continuar.",
      400,
      "CREDIT_NOTE_KEY_REQUIRED",
      true,
    );
  }

  // Hash the normalized caller inputs, before resolving date, exchange rate or issuer settings.
  const requestHash = buildInvoiceAttemptHash({
    invoiceId,
    tipoNota,
    exchangeRate,
    invoiceDate,
    manualTotals,
  });
  const attempts = prisma.creditNoteIssuanceAttempt;
  // Older reservation clients can resume their identical in-flight request without a key.
  const legacyAttempt =
    !idempotencyKey &&
    (await attempts.findUnique({
      where: { active_invoice_id: invoiceId },
    }));
  if (legacyAttempt) {
    if (legacyAttempt.request_hash !== requestHash) throw seriesError();
    return continueCreditNoteAttempt(legacyAttempt);
  }

  const requestKey = idempotencyKey ?? randomUUID();
  const where = {
    id_agency_request_key: { id_agency: agencyId, request_key: requestKey },
  };
  let attempt = await attempts.findUnique({ where });
  if (!attempt) {
    try {
      attempt = await attempts.create({
        data: {
          id_agency: agencyId,
          invoice_id: invoiceId,
          request_key: requestKey,
          request_hash: requestHash,
        },
      });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== "P2002"
      )
        throw error;
      attempt = await attempts.findUniqueOrThrow({ where });
    }
  }
  if (
    attempt.invoice_id !== invoiceId ||
    attempt.request_hash !== requestHash
  ) {
    throw new CreditNoteRequestError(
      "Esta clave de intento ya fue usada con otros datos.",
      409,
      "CREDIT_NOTE_KEY_CONFLICT",
    );
  }
  if (attempt.status !== "PENDING") return continueCreditNoteAttempt(attempt);

  let context: Awaited<ReturnType<typeof getCreditNoteVoucherContext>>;
  let reservation:
    | { existing: CreditNoteIssuanceAttempt }
    | { claimed: CreditNoteIssuanceAttempt };
  try {
    if (!invoice.payloadAfip) {
      throw new CreditNoteRequestError(
        "La factura original no tiene datos fiscales.",
        400,
        "CREDIT_NOTE_SOURCE_INVALID",
      );
    }
    const description = describeCreditNote(invoice, data);
    await refreshIssuerRegime(agencyId);
    await checkIssuerForNewCreditNote(prisma, agencyId);
    context = await getCreditNoteVoucherContext(agencyId);
    const { issuer, salesPoint } = context;
    const series = `credit-note:${issuer.environment}:${issuer.cuit}:${salesPoint}:${tipoNota}`;

    reservation = await prisma.$transaction(
      async (tx) => {
        const current = await lockCreditNoteAttempt(tx, attempt.id);
        if (current.status !== "PENDING") return { existing: current };
        // Serialize reading last+1 and committing the durable reservation for this issuer/series.
        const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${series}, 0)) AS locked
      `;
        if (
          !lock?.locked ||
          (await tx.creditNoteIssuanceAttempt.findFirst({
            where: {
              OR: [{ active_series: series }, { active_invoice_id: invoiceId }],
            },
            select: { id: true },
          }))
        )
          throw seriesError();

        const voucher = await prepareCreditNoteVoucher(
          context,
          tipoNota,
          description.receptorDocNumber,
          description.receptorDocTipo,
          description.serviceDetails,
          description.afipCurrency,
          exchangeRate,
          invoiceDate,
          description.cbtesAsoc,
          description.serviceDates,
        );
        const prepared: PreparedCreditNote = {
          voucher,
          recipient: invoice.recipient,
          items: description.items,
          serviceDates: description.serviceDates,
        };
        const claimed = await tx.creditNoteIssuanceAttempt.update({
          where: { id: current.id },
          data: {
            status: "PROCESSING",
            active_series: series,
            active_invoice_id: invoiceId,
            issuer_cuit: issuer.cuit,
            issuer_environment: issuer.environment,
            prepared_payload: prepared,
          },
        });
        return { claimed };
      },
      { timeout: 35_000 },
    );
  } catch (error) {
    // This update and the reservation use the same row, including during concurrent retries.
    const closed = await attempts.updateMany({
      where: { id: attempt.id, status: "PENDING" },
      data: { status: "FAILED" },
    });
    if (!closed.count) throw pendingError();
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      error = seriesError();
    }
    if (error instanceof CreditNoteRequestError) {
      throw new CreditNoteRequestError(
        error.message,
        error.status,
        error.code,
        true,
      );
    }
    logArca("warn", "Credit note preparation failed", { agencyId, invoiceId });
    const message =
      error instanceof Error &&
      !(error instanceof Prisma.PrismaClientKnownRequestError)
        ? error.message
        : "La nota no pudo prepararse para el envío a ARCA.";
    throw new CreditNoteRequestError(
      message,
      400,
      "CREDIT_NOTE_NOT_SENT",
      true,
    );
  }

  if ("existing" in reservation)
    return continueCreditNoteAttempt(reservation.existing);
  return continueCreditNoteAttempt(reservation.claimed, context);
}
