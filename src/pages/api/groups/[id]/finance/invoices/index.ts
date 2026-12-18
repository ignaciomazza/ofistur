import type { NextApiRequest, NextApiResponse } from "next";
import prisma from "@/lib/prisma";
import { encodePublicId } from "@/lib/publicIds";
import { groupApiError } from "@/lib/groups/apiErrors";
import {
  isMissingGroupFinanceTableError,
  parseOptionalPositiveInt,
  parseScopeFilter,
  requireGroupFinanceContext,
  toAmountNumber,
} from "@/lib/groups/financeShared";
import { isGroupFinanceRequestError } from "@/lib/groups/groupFinanceMutationGuards";
import { resolveGroupInvoiceSource } from "@/services/groups/invoiceSource";
import { handleInvoiceCreation } from "@/pages/api/invoices";
import { hasSchemaColumn } from "@/lib/schemaColumns";
import {
  continuePreparedInvoice,
  isInvoiceLinkedToAttempt,
  readInvoiceAttempt,
} from "@/services/invoiceAttemptProcessing";
import { getInvoiceCae } from "@/utils/invoiceFiscalAuthorization";
import { buildSyntheticContextBookingId } from "@/lib/groups/inventoryServiceRefs";

export const config = { maxDuration: 60 };
const param = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", ["GET", "POST"]);
    return res.status(405).end();
  }
  const ctx = await requireGroupFinanceContext(req, res, {
    operation: "billing",
    write: req.method === "POST",
  });
  if (!ctx) return;
  const schemaReady = await hasSchemaColumn("Invoice", "travel_group_id");
  const recoveryReady = schemaReady && await hasSchemaColumn("InvoiceIssuanceAttempt", "active_series");
  const recovering = req.method === "POST" && req.body?.action === "recover";
  const statusOnly = req.method === "GET" && req.query.requestKey !== undefined;
  const queryKey = statusOnly ? param(req.query.requestKey) : req.body?.requestKey;
  const requestKey = typeof queryKey === "string" ? queryKey.trim() : "";
  if (recovering || statusOnly) {
    const passengerId = parseOptionalPositiveInt(
      statusOnly ? param(req.query.passengerId) : req.body?.passengerId,
    );
    if (!passengerId || requestKey.length < 16 || requestKey.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Falta identificar el pasajero y el intento de facturación.",
      });
    }

    res.setHeader("Cache-Control", "private, no-store");
    if (!recoveryReady) {
      return res.status(503).json({
        success: false,
        message: "La integración fiscal de Grupales requiere la migración pendiente.",
      });
    }
    const attempt = await prisma.invoiceIssuanceAttempt.findFirst({
      where: {
        id_agency: ctx.auth.id_agency,
        travel_group_passenger_id: passengerId,
        groupPassenger: {
          id_agency: ctx.auth.id_agency,
          travel_group_id: ctx.group.id_travel_group,
        },
        OR: [{ request_key: requestKey }, { alternate_request_keys: { has: requestKey } }],
      },
      include: { invoice: { include: { InvoiceItem: true } } },
    });
    const result = recovering && attempt
      ? await continuePreparedInvoice(req, attempt)
      : { ...readInvoiceAttempt(attempt), invoice: attempt?.invoice ?? undefined };
    const invoice = result.invoice;
    const invoices = invoice && attempt && invoice.travel_group_id === ctx.group.id_travel_group &&
        isInvoiceLinkedToAttempt(attempt, invoice) ? [{
      ...invoice,
      is_internal: false,
      source_type: "GROUP",
      public_id: encodePublicId({ t: "invoice", a: invoice.id_agency, i: invoice.agency_invoice_id }),
    }] : [];
    const ok = statusOnly || invoices.length > 0 || result.attemptStatus === "NOT_FOUND";
    return res.status(ok ? 200 : 409).json({
      success: ok,
      complete: invoices.length > 0,
      attemptStatus: result.attemptStatus,
      canStartAgain: result.canStartAgain,
      requestKey,
      message: result.message,
      invoices,
    });
  }
  if (req.method === "GET") {
    const passengerId = parseOptionalPositiveInt(param(req.query.passengerId));
    const scope = parseScopeFilter(param(req.query.scope));
    if (!scope)
      return groupApiError(
        res,
        400,
        "El contexto de la consulta es inválido.",
        { code: "GROUP_FINANCE_SCOPE_INVALID" },
      );
    const scopeWhere =
      scope.departureId === undefined
        ? {}
        : { travel_group_departure_id: scope.departureId };
    const [fiscal, internal] = await Promise.all([
      schemaReady
        ? prisma.invoice.findMany({
            where: {
              id_agency: ctx.auth.id_agency,
              travel_group_id: ctx.group.id_travel_group,
              ...(passengerId
                ? { travel_group_passenger_id: passengerId }
                : {}),
              ...(scope.departureId === undefined
                ? {}
                : { groupPassenger: scopeWhere }),
            },
            include: { InvoiceItem: true },
            orderBy: { issue_date: "desc" },
            take: 200,
          })
        : Promise.resolve([]),
      prisma.travelGroupInvoice
        .findMany({
          where: {
            id_agency: ctx.auth.id_agency,
            travel_group_id: ctx.group.id_travel_group,
            ...scopeWhere,
            ...(passengerId ? { travel_group_passenger_id: passengerId } : {}),
          },
          orderBy: { issue_date: "desc" },
          take: 200,
        })
        .catch((error) => {
          if (isMissingGroupFinanceTableError(error) || error?.code === "P2021")
            return [];
          throw error;
        }),
    ]);
    return res.status(200).json({
      success: true,
      schema_ready: schemaReady,
      invoices: [
        ...fiscal.filter((invoice) => getInvoiceCae(invoice.payloadAfip)).map((invoice) => ({
          ...invoice,
          is_internal: false,
          source_type: "GROUP",
          public_id: encodePublicId({
            t: "invoice",
            a: invoice.id_agency,
            i: invoice.agency_invoice_id,
          }),
        })),
        ...internal.map((invoice) => ({
          id_invoice: -invoice.id_travel_group_invoice,
          internal_group_invoice_id: invoice.id_travel_group_invoice,
          internal_service_refs: invoice.service_refs,
          agency_invoice_id: invoice.agency_travel_group_invoice_id,
          id_agency: invoice.id_agency,
          public_id: null,
          invoice_number: invoice.invoice_number,
          issue_date: invoice.issue_date,
          total_amount: toAmountNumber(invoice.total_amount),
          currency: invoice.currency,
          status: invoice.status,
          type: invoice.type,
          recipient: invoice.recipient,
          client_id: invoice.client_id,
          payloadAfip: invoice.payload_afip,
          bookingId_booking: null,
          booking: null,
          travel_group_passenger_id: invoice.travel_group_passenger_id,
          is_internal: true,
          source_type: "GROUP",
        })),
      ],
    });
  }
  if (!recoveryReady)
    return groupApiError(
      res,
      503,
      "La integración fiscal de Grupales requiere la migración pendiente.",
      { code: "GROUP_FISCAL_SCHEMA_NOT_READY" },
    );
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body))
      return groupApiError(res, 400, "Revisá los datos de la factura.", {
        code: "GROUP_FINANCE_BODY_INVALID",
        canStartAgain: true,
      });
    const passengerId = parseOptionalPositiveInt(body.passengerId);
    if (!passengerId)
      return groupApiError(res, 400, "Seleccioná un pasajero para facturar.", {
        code: "GROUP_FINANCE_PASSENGER_INVALID",
        canStartAgain: true,
      });
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
    if (idempotencyKey.length < 16 || idempotencyKey.length > 100) {
      return res.status(400).json({
        success: false,
        canStartAgain: true,
        message: "Falta la clave del intento de facturación.",
      });
    }
    const existing = await prisma.invoiceIssuanceAttempt.findFirst({
      where: {
        id_agency: ctx.auth.id_agency,
        travel_group_passenger_id: passengerId,
        groupPassenger: { id_agency: ctx.auth.id_agency, travel_group_id: ctx.group.id_travel_group },
        OR: [{ request_key: idempotencyKey }, { alternate_request_keys: { has: idempotencyKey } }],
      },
    });
    if (existing && ["AUTHORIZED", "PREPARED", "PROCESSING", "PERSISTED", "REVIEW_REQUIRED", "FAILED"].includes(existing.status)) {
      const result = await continuePreparedInvoice(req, existing);
      return res.status(result.invoice ? 201 : 409).json({
        success: Boolean(result.invoice),
        complete: Boolean(result.invoice),
        attemptStatus: result.attemptStatus,
        canStartAgain: result.canStartAgain,
        requestKey: idempotencyKey,
        message: result.message,
        invoices: result.invoice ? [{
          ...result.invoice,
          public_id: encodePublicId({
            t: "invoice", a: result.invoice.id_agency, i: result.invoice.agency_invoice_id,
          }),
        }] : [],
      });
    }
    const serviceIds = Array.isArray(body.services)
      ? body.services.map(Number)
      : [];
    const source = await resolveGroupInvoiceSource(
      ctx,
      passengerId,
      serviceIds,
      body.manualTotals == null ? { revisions: body.inventoryTaxRevisions } : undefined,
    );
    if (body.clientId != null && Number(body.clientId) !== source.clientId)
      return groupApiError(
        res,
        409,
        "El receptor no corresponde al pasajero.",
        { code: "GROUP_FINANCE_INVOICE_PASSENGER_CLIENT_MISMATCH" },
      );
    // Only adapt the operational source; validation, issuer checks, ARCA, numbering,
    // recovery and persistence all run through the ordinary invoice pipeline.
    req.body = {
      ...body,
      bookingId: buildSyntheticContextBookingId({
        groupId: source.groupId,
        passengerId,
      }),
      clientIds: [source.clientId],
      services: serviceIds,
    };
    return handleInvoiceCreation(req, res, source);
  } catch (error) {
    if (isGroupFinanceRequestError(error))
      return groupApiError(res, error.status, error.message, {
        code: error.code,
        solution: error.solution,
        canStartAgain: true,
      });
    throw error;
  }
}
