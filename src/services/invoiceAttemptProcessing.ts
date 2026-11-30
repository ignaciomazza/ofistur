import { Prisma, type InvoiceIssuanceAttempt } from "@prisma/client";
import type { NextApiRequest } from "next";
import prisma from "@/lib/prisma";
import { dateFromDateKeyInBuenosAires } from "@/lib/buenosAiresDate";
import { getNextAgencyCounter } from "@/lib/agencyCounters";
import { getAfipIssuanceSession, type AfipIssuerIdentity } from "@/services/afip/afipConfig";
import {
  recoverPreparedVoucherService,
  submitPreparedInvoiceVoucher,
} from "@/services/afip/createVoucherService";
import { isInvoiceAttemptFresh } from "@/services/invoiceIssuanceAttempts";
import { getInvoiceCae } from "@/utils/invoiceFiscalAuthorization";
import { buildInvoiceNumber, buildInvoiceNumberLegacy } from "@/utils/invoiceNumbers";
import type { InvoiceWithItems } from "@/services/invoices";

export interface InvoiceFiscalContext {
  bookingId: number | null;
  groupId?: number;
  recipient: string;
  items: Array<Omit<Prisma.InvoiceItemCreateManyInput, "id" | "invoiceId">>;
  payload: Prisma.JsonObject;
}

export interface InvoiceAttemptResult {
  attemptStatus: string;
  canStartAgain: boolean;
  message?: string;
  invoice?: InvoiceWithItems;
}

export function getInvoiceIssuanceSession(agencyId: number, forGroup: boolean) {
  return getAfipIssuanceSession(agencyId, { strictAgencyCredentials: forGroup });
}

export function readInvoiceAttempt(
  attempt: Pick<InvoiceIssuanceAttempt, "status" | "error_message"> | null,
): InvoiceAttemptResult {
  return {
    attemptStatus: attempt?.status === "PREPARED" ? "PROCESSING" : attempt?.status ?? "NOT_FOUND",
    canStartAgain: !attempt || attempt.status === "FAILED",
    message: attempt?.error_message ?? undefined,
  };
}

export async function reservePreparedInvoice(
  id: number,
  claimedAt: Date,
  issuer: AfipIssuerIdentity,
  voucher: Prisma.JsonObject,
  context: InvoiceFiscalContext,
) {
  const active_series = `invoice:${issuer.environment}:${issuer.cuit}:${voucher.PtoVta}:${voucher.CbteTipo}`;
  try {
    const result = await prisma.invoiceIssuanceAttempt.updateMany({
      where: { id_invoice_issuance_attempt: id, status: "PREPARING", updated_at: claimedAt },
      data: {
        status: "PREPARED",
        active_series,
        issuer_cuit: issuer.cuit,
        issuer_environment: issuer.environment,
        prepared_payload: voucher,
        fiscal_context: JSON.parse(JSON.stringify(context)),
      },
    });
    if (result.count !== 1) throw new Error("El intento cambió de estado antes del envío a ARCA.");
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new Error("Hay una factura pendiente en esta serie de ARCA. Recuperala antes de emitir otra.");
    }
    throw error;
  }
}

/** A lookup made before this transition can never prove this attempt was sent. */
export async function beginInvoiceSubmission(id: number) {
  const { count } = await prisma.invoiceIssuanceAttempt.updateMany({
    where: { id_invoice_issuance_attempt: id, status: "PREPARED" },
    data: { status: "PROCESSING" },
  });
  if (!count) throw new Error("Otro proceso ya está atendiendo el intento de facturación.");
}

function authorizedVoucher(payload: Prisma.JsonValue): payload is Prisma.JsonObject {
  return Boolean(getInvoiceCae({ voucherData: payload }));
}

function storedIssuer(attempt: InvoiceIssuanceAttempt): AfipIssuerIdentity | null {
  if (
    !attempt.issuer_cuit ||
    (attempt.issuer_environment !== "production" && attempt.issuer_environment !== "testing")
  ) return null;

  return { cuit: attempt.issuer_cuit, environment: attempt.issuer_environment };
}

export function isInvoiceLinkedToAttempt(
  attempt: InvoiceIssuanceAttempt,
  invoice: InvoiceWithItems,
): boolean {
  return (
    invoice.id_agency === attempt.id_agency &&
    invoice.client_id === attempt.client_id &&
    invoice.bookingId_booking === attempt.booking_id &&
    invoice.travel_group_passenger_id === attempt.travel_group_passenger_id &&
    (attempt.travel_group_passenger_id == null || invoice.travel_group_id != null) &&
    Boolean(getInvoiceCae(invoice.payloadAfip))
  );
}

/** Two requests may recover the same CAE; only one writes the local voucher. */
async function persistAuthorizedInvoice(
  attempt: InvoiceIssuanceAttempt,
  voucherData: Prisma.JsonObject,
  qrBase64: string,
  legacyReservationContext?: InvoiceFiscalContext,
): Promise<InvoiceAttemptResult> {
  const id = attempt.id_invoice_issuance_attempt;
  const issuer = storedIssuer(attempt);
  const context = (attempt.fiscal_context as unknown as InvoiceFiscalContext | null) ?? legacyReservationContext;
  const ptoVta = Number(voucherData.PtoVta);
  const cbteTipo = Number(voucherData.CbteTipo);
  const number = Number(voucherData.CbteDesde);
  const cae = getInvoiceCae({ voucherData });
  const date = String(voucherData.CbteFch ?? "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  const issueDate = dateFromDateKeyInBuenosAires(date);
  if (
    (!issuer && !legacyReservationContext) || !context || !cae || !issueDate ||
    !Number.isSafeInteger(ptoVta) || ptoVta <= 0 ||
    !Number.isSafeInteger(number) || number <= 0 ||
    attempt.cbte_tipo !== cbteTipo || !Number.isFinite(Number(voucherData.ImpTotal))
  ) {
    return requireInvoiceReview(attempt, "Los datos fiscales del intento no son suficientes para guardar la factura.");
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(77445::integer, ${attempt.id_agency}::integer)`;
    const current = await tx.invoiceIssuanceAttempt.findUniqueOrThrow({
      where: { id_invoice_issuance_attempt: id },
      include: { invoice: { include: { InvoiceItem: true } } },
    });
    if (current.status === "PERSISTED" && current.invoice) {
      return isInvoiceLinkedToAttempt(current, current.invoice)
        ? { ...readInvoiceAttempt(current), invoice: current.invoice }
        : { ...readInvoiceAttempt(current), attemptStatus: "REVIEW_REQUIRED", message: "La factura local autorizada requiere revisión." };
    }
    if (current.status !== "AUTHORIZED") return readInvoiceAttempt(current);

    const invoiceNumber = buildInvoiceNumber(ptoVta, cbteTipo, number);
    const existing = await tx.invoice.findFirst({
      where: {
        id_agency: attempt.id_agency,
        pto_vta: ptoVta,
        cbte_tipo: cbteTipo,
        invoice_number: {
          in: [invoiceNumber, buildInvoiceNumberLegacy(ptoVta, number), String(number)],
        },
      },
      include: { InvoiceItem: true, issuanceAttempt: { select: { id_invoice_issuance_attempt: true } } },
    });
    let invoice: InvoiceWithItems;
    if (existing) {
      const { issuanceAttempt, ...candidate } = existing;
      const saved = candidate.payloadAfip as {
        voucherData?: { DocTipo?: unknown; DocNro?: unknown };
        issuer?: AfipIssuerIdentity;
      } | null;
      if (
        candidate.bookingId_booking !== context.bookingId ||
        candidate.travel_group_id !== (context.groupId ?? null) ||
        candidate.travel_group_passenger_id !== attempt.travel_group_passenger_id ||
        candidate.client_id !== attempt.client_id ||
        getInvoiceCae(candidate.payloadAfip) !== cae ||
        Number(saved?.voucherData?.DocTipo) !== Number(voucherData.DocTipo) ||
        Number(saved?.voucherData?.DocNro) !== Number(voucherData.DocNro) ||
        (saved?.issuer && (!issuer || saved.issuer.cuit !== issuer.cuit || saved.issuer.environment !== issuer.environment)) ||
        (issuanceAttempt && issuanceAttempt.id_invoice_issuance_attempt !== id)
      ) {
        const review = await tx.invoiceIssuanceAttempt.update({
          where: { id_invoice_issuance_attempt: id },
          data: {
            status: "REVIEW_REQUIRED",
            error_message: "Esa numeración corresponde a otra factura local. El intento requiere revisión.",
          },
        });
        return readInvoiceAttempt(review);
      }
      invoice = candidate;
    } else {
      const agencyInvoiceId = await getNextAgencyCounter(tx, attempt.id_agency, "invoice");
      invoice = await tx.invoice.create({
        data: {
          agency_invoice_id: agencyInvoiceId,
          id_agency: attempt.id_agency,
          invoice_number: invoiceNumber,
          pto_vta: ptoVta,
          cbte_tipo: cbteTipo,
          issue_date: issueDate,
          total_amount: Number(voucherData.ImpTotal),
          currency: attempt.currency,
          status: "Autorizada",
          type: cbteTipo === 1 ? "Factura A" : "Factura B",
          recipient: context.recipient,
          client_id: attempt.client_id,
          bookingId_booking: context.bookingId,
          travel_group_id: context.groupId,
          travel_group_passenger_id: attempt.travel_group_passenger_id,
          payloadAfip: {
            ...context.payload,
            voucherData,
            afipResponse: { CAE: cae, CAEFchVto: voucherData.CAEFchVto },
            ...(issuer ? { issuer } : {}),
            qrBase64,
          },
          InvoiceItem: { createMany: { data: context.items } },
        },
        include: { InvoiceItem: true },
      });
    }

    const persisted = await tx.invoiceIssuanceAttempt.update({
      where: { id_invoice_issuance_attempt: id },
      data: {
        status: "PERSISTED",
        active_key: attempt.travel_group_passenger_id == null ? null : current.active_key,
        active_series: null,
        invoice_id: invoice.id_invoice,
        error_message: null,
      },
    });
    return { ...readInvoiceAttempt(persisted), invoice };
  });
}

async function requireInvoiceReview(attempt: InvoiceIssuanceAttempt, message: string) {
  await prisma.invoiceIssuanceAttempt.updateMany({
    where: {
      id_invoice_issuance_attempt: attempt.id_invoice_issuance_attempt,
      status: { in: ["PREPARED", "PROCESSING", "AUTHORIZED"] },
    },
    data: { status: "REVIEW_REQUIRED", error_message: message },
  });
  return { ...readInvoiceAttempt(attempt), attemptStatus: "REVIEW_REQUIRED", message };
}

export async function failInvoiceAttempt(
  attempt: InvoiceIssuanceAttempt,
  message: string,
  status: "PENDING" | "PREPARING" | "PREPARED" | "PROCESSING",
) {
  const { count } = await prisma.invoiceIssuanceAttempt.updateMany({
    where: {
      id_invoice_issuance_attempt: attempt.id_invoice_issuance_attempt,
      status,
      updated_at: attempt.updated_at,
    },
    data: {
      status: "FAILED",
      active_key: attempt.travel_group_passenger_id == null ? attempt.active_key : null,
      active_series: null,
      error_message: message,
    },
  });
  return count === 1;
}

export async function recordAuthorizedInvoice(
  attempt: InvoiceIssuanceAttempt,
  details: Prisma.JsonObject,
  qrBase64: string,
): Promise<InvoiceAttemptResult> {
  if (!authorizedVoucher(details)) {
    return { ...readInvoiceAttempt(attempt), message: "ARCA no confirmó un CAE válido." };
  }
  await prisma.invoiceIssuanceAttempt.updateMany({
    where: { id_invoice_issuance_attempt: attempt.id_invoice_issuance_attempt, status: "PROCESSING" },
    data: { status: "AUTHORIZED", authorized_payload: details, qr_base64: qrBase64, error_message: null },
  });
  return persistAuthorizedInvoice(attempt, details, qrBase64);
}

/** Consult a pending voucher before ever resending its exact reserved number. */
export async function continuePreparedInvoice(
  req: NextApiRequest,
  attempt: InvoiceIssuanceAttempt,
  legacyReservationContext?: InvoiceFiscalContext,
): Promise<InvoiceAttemptResult> {
  const state = readInvoiceAttempt(attempt);
  const id = attempt.id_invoice_issuance_attempt;
  if (attempt.invoice_id) {
    const invoice = await prisma.invoice.findFirst({
      where: { id_invoice: attempt.invoice_id, id_agency: attempt.id_agency },
      include: { InvoiceItem: true },
    });
    return invoice && isInvoiceLinkedToAttempt(attempt, invoice)
      ? { ...state, invoice }
      : { ...state, attemptStatus: "REVIEW_REQUIRED", message: "La factura local autorizada requiere revisión." };
  }
  if (attempt.status === "AUTHORIZED" && attempt.qr_base64 && authorizedVoucher(attempt.authorized_payload)) {
    try {
      return await persistAuthorizedInvoice(
        attempt,
        attempt.authorized_payload,
        attempt.qr_base64,
        attempt.travel_group_passenger_id == null ? legacyReservationContext : undefined,
      );
    } catch {
      return { ...state, message: "ARCA autorizó la factura. Reintentá para completar su registro local." };
    }
  }
  if (attempt.status === "PENDING" || attempt.status === "PREPARING") {
    if (isInvoiceAttemptFresh(attempt)) return state;
    const message = "La preparación se interrumpió antes de reservar un comprobante. Podés iniciar un intento nuevo.";
    const failed = await failInvoiceAttempt(attempt, message, attempt.status);
    return failed ? { attemptStatus: "FAILED", canStartAgain: true, message } : state;
  }
  if (!["PREPARED", "PROCESSING", "AUTHORIZED"].includes(attempt.status)) return state;

  const issuer = storedIssuer(attempt);
  const prepared = attempt.prepared_payload as Prisma.JsonObject | null;
  if (!issuer || !prepared || !attempt.fiscal_context || !attempt.active_series) {
    return requireInvoiceReview(attempt, "El intento anterior no tiene una identidad fiscal verificable. Requiere revisión.");
  }
  try {
    const session = await getInvoiceIssuanceSession(attempt.id_agency, attempt.travel_group_passenger_id != null);
    if (issuer.cuit !== session.issuer.cuit || issuer.environment !== session.issuer.environment) {
      return { ...state, message: "Restablecé el CUIT y ambiente de ARCA del intento para recuperarlo." };
    }

    if (attempt.status === "PREPARED") {
      const result = await submitPreparedInvoiceVoucher(req, session, prepared, true, () => beginInvoiceSubmission(id));
      const current = await prisma.invoiceIssuanceAttempt.findUniqueOrThrow({
        where: { id_invoice_issuance_attempt: id },
      });
      if (result.success && result.details && result.qrBase64) {
        return await recordAuthorizedInvoice(current, result.details, result.qrBase64);
      }
      if (result.occupiedBeforeSubmission || result.rejected) {
        const failed = await failInvoiceAttempt(current, result.message, result.rejected ? "PROCESSING" : "PREPARED");
        if (failed) return { attemptStatus: "FAILED", canStartAgain: true, message: result.message };
      }
      return { ...readInvoiceAttempt(current), message: result.message };
    }

    const prior = await recoverPreparedVoucherService(req, prepared, session);
    if (prior.status === "AUTHORIZED") {
      return await recordAuthorizedInvoice(attempt, prior.details, prior.qrBase64);
    }
    if (prior.status === "CONFLICT") return requireInvoiceReview(attempt, prior.message);
    if (prior.status !== "NOT_FOUND") return { ...state, message: prior.message };
    if (attempt.status !== "PROCESSING" || isInvoiceAttemptFresh(attempt, new Date(), 60_000)) {
      return { ...state, message: "La emisión sigue pendiente. Esperá unos segundos y recuperá el mismo intento." };
    }
    const resumedAt = new Date();
    const claimed = await prisma.invoiceIssuanceAttempt.updateMany({
      where: { id_invoice_issuance_attempt: id, status: "PROCESSING", updated_at: attempt.updated_at },
      data: { updated_at: resumedAt },
    });
    if (!claimed.count) return state;

    const result = await submitPreparedInvoiceVoucher(req, session, prepared);
    if (result.success && result.details && result.qrBase64) {
      return await recordAuthorizedInvoice(attempt, result.details, result.qrBase64);
    }
    if (result.rejected) {
      const failed = await failInvoiceAttempt({ ...attempt, updated_at: resumedAt }, result.message, "PROCESSING");
      return failed ? { attemptStatus: "FAILED", canStartAgain: true, message: result.message } : state;
    }
    return { ...state, message: result.message };
  } catch (error) {
    return { ...state, message: error instanceof Error ? error.message : "No pudimos recuperar la factura." };
  }
}
