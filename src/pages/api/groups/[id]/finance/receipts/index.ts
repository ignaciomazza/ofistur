import { validateGroupReceiptReferences } from "@/services/groups/receiptReferences";
import {
  resolveReceiptOperatorCredit,
  syncReceiptOperatorCredit,
} from "@/services/groups/receiptOperatorCredit";
import { readGroupReceiptServiceAllocations } from "@/lib/groups/receiptServiceAllocations";
import { resolveGroupReceiptServiceAllocations } from "@/services/groups/receiptServiceAllocations";
import type { NextApiRequest, NextApiResponse } from "next";
import { Prisma, type TravelGroupReceiptCreditRequest } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getNextAgencyCounter } from "@/lib/agencyCounters";
import { groupApiError } from "@/lib/groups/apiErrors";
import {
  isMissingGroupFinanceTableError,
  normalizeCurrencyCode,
  parseDateInput,
  parseOptionalPositiveInt,
  parseScopeFilter,
  requireGroupFinanceContext,
  toAmountNumber,
  toDecimal,
} from "@/lib/groups/financeShared";
import { validateGroupReceiptDebtForPassenger } from "@/lib/groups/groupReceiptDebtContext";
import {
  GroupFinanceRequestError,
  isGroupFinanceRequestError,
} from "@/lib/groups/groupFinanceMutationGuards";
import { hasSchemaColumn } from "@/lib/schemaColumns";
import {
  asGroupReceiptMetadata,
  normalizeGroupReceiptPdfItems,
  normalizeGroupReceiptStoredPayments,
  readGroupReceiptPdfItemsFromMetadata,
  readGroupReceiptPaymentsFromMetadata,
  resolveGroupReceiptVerificationState,
  withGroupReceiptPdfItemsInMetadata,
  withGroupReceiptPaymentsInMetadata,
} from "@/lib/groups/groupReceiptMetadata";
import {
  planGroupReceiptClientPayments,
  settleGroupReceiptClientPayments,
} from "@/lib/groups/groupReceiptPaymentSettlement";
import {
  GROUP_COLLECTION_TRANSACTION_OPTIONS,
  findGroupCollectionAttempt,
  hashGroupCollectionRequest,
  isGroupCollectionRequestKey,
  reversedGroupCollectionReceiptIds,
  saveGroupCollectionAttempt,
} from "@/services/groups/collectionAttempts";

type ReceiptRow = {
  id_travel_group_receipt: number;
  agency_travel_group_receipt_id: number | null;
  travel_group_departure_id: number | null;
  travel_group_passenger_id: number;
  client_id: number;
  issue_date: Date;
  amount: Prisma.Decimal | number | string;
  amount_string: string;
  amount_currency: string;
  concept: string;
  currency: string;
  payment_method: string | null;
  payment_fee_amount: Prisma.Decimal | number | string | null;
  account: string | null;
  base_amount: Prisma.Decimal | number | string | null;
  base_currency: string | null;
  counter_amount: Prisma.Decimal | number | string | null;
  counter_currency: string | null;
  client_ids: number[] | null;
  service_refs: number[] | null;
  metadata: Prisma.JsonValue | null;
  verification_status?: string | null;
  verified_at?: Date | null;
  verified_by?: number | null;
  booking_id: number | null;
};

function toIsoDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : new Date().toISOString();
}

function buildReceiptResponse(
  row: ReceiptRow,
  hasVerificationColumns: boolean,
) {
  const numericAgencyId = row.agency_travel_group_receipt_id;
  const fallbackNumber = row.id_travel_group_receipt;
  const receiptNumber = String(numericAgencyId ?? fallbackNumber).padStart(
    6,
    "0",
  );
  const contextId = row.booking_id ?? 0;
  const verificationState = resolveGroupReceiptVerificationState({
    hasVerificationColumns,
    columnStatus: row.verification_status,
    columnVerifiedAt: row.verified_at,
    columnVerifiedBy: row.verified_by,
    metadata: row.metadata,
  });
  const payments = readGroupReceiptPaymentsFromMetadata(row.metadata).map(
    ({ fee_mode, fee_value, ...line }) => ({
      ...line,
      ...(fee_mode === undefined ? {} : { fee_mode }),
      ...(fee_value === undefined ? {} : { fee_value }),
    }),
  );
  const pdfItems = readGroupReceiptPdfItemsFromMetadata(row.metadata);

  return {
    id_receipt: row.id_travel_group_receipt,
    agency_receipt_id: row.agency_travel_group_receipt_id,
    public_id: null,
    receipt_number: `GR-${receiptNumber}`,
    issue_date: toIsoDate(row.issue_date),
    amount: toAmountNumber(row.amount),
    amount_string: row.amount_string,
    amount_currency: normalizeCurrencyCode(row.amount_currency),
    concept: row.concept,
    currency: row.currency,
    payment_method: row.payment_method,
    payment_fee_amount:
      row.payment_fee_amount == null
        ? null
        : toAmountNumber(row.payment_fee_amount),
    account: row.account,
    base_amount:
      row.base_amount == null ? null : toAmountNumber(row.base_amount),
    base_currency: row.base_currency,
    counter_amount:
      row.counter_amount == null ? null : toAmountNumber(row.counter_amount),
    counter_currency: row.counter_currency,
    payments,
    operator_credit_enabled:
      asGroupReceiptMetadata(row.metadata).operator_credit_version === 1,
    pdf_items: pdfItems,
    verification_status: verificationState.status,
    verification_status_source: verificationState.source,
    verified_at: verificationState.verifiedAt
      ? verificationState.verifiedAt.toISOString()
      : null,
    verified_by: verificationState.verifiedBy,
    context_id: contextId,
    bookingId_booking: contextId,
    ...(contextId
      ? {
          context: { id_context: contextId, agency_context_id: null },
          booking: { id_booking: contextId },
        }
      : {}),
    service_allocations: readGroupReceiptServiceAllocations(row.metadata),
    service_allocations_enabled:
      !!row.metadata &&
      typeof row.metadata === "object" &&
      !Array.isArray(row.metadata) &&
      row.metadata.service_allocations_version === 1,
    serviceIds: Array.isArray(row.service_refs) ? row.service_refs : [],
    clientIds: Array.isArray(row.client_ids) ? row.client_ids : [row.client_id],
    travel_group_passenger_id: row.travel_group_passenger_id,
    travel_group_departure_id: row.travel_group_departure_id,
  };
}

async function replayReceipt(
  tx: Prisma.TransactionClient,
  attempt: TravelGroupReceiptCreditRequest,
  lookupOnly: boolean,
) {
  const result = attempt.result;
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const reversedIds = await reversedGroupCollectionReceiptIds(tx, attempt);
    if (!reversedIds.length) return { status: 200, result };
    return {
      status: lookupOnly ? 200 : 409,
      result: {
        ...result,
        reversed_receipt_ids: reversedIds,
        ...(!lookupOnly
          ? {
              code: "GROUP_RECEIPT_REQUEST_REVERSED",
              error: "El recibo de esta operación ya fue eliminado.",
            }
          : {}),
      },
    };
  }

  // Before the migration only the receipt reference was stored.
  const receipt =
    attempt.receipt_id == null
      ? null
      : await tx.travelGroupReceipt.findFirst({
          where: {
            id_travel_group_receipt: attempt.receipt_id,
            id_agency: attempt.id_agency,
            travel_group_id: attempt.travel_group_id,
          },
        });
  if (!receipt) {
    const reversedIds =
      attempt.receipt_id == null ? attempt.receipt_ids : [attempt.receipt_id];
    return {
      status: lookupOnly && reversedIds.length ? 200 : 409,
      result: {
        code: "GROUP_RECEIPT_REQUEST_REVERSED",
        error: "El recibo de esta operación ya fue eliminado.",
        reversed_receipt_ids: reversedIds,
        ...(reversedIds.length
          ? { receipt: { id_receipt: reversedIds[0] } }
          : {}),
      },
    };
  }
  const passenger = await tx.travelGroupPassenger.findFirst({
    where: {
      id_travel_group_passenger: receipt.travel_group_passenger_id,
      id_agency: attempt.id_agency,
      travel_group_id: attempt.travel_group_id,
    },
    select: { booking_id: true },
  });
  return {
    status: 200,
    result: {
      success: true,
      receipt: buildReceiptResponse(
        { ...receipt, booking_id: passenger?.booking_id ?? null },
        true,
      ),
    },
  };
}

async function handleGet(req: NextApiRequest, res: NextApiResponse) {
  const lookup = req.query.request_key !== undefined;
  if (lookup) res.setHeader("Cache-Control", "private, no-store");
  const ctx = await requireGroupFinanceContext(req, res, {
    operation: "receipts",
  });
  if (!ctx) return;

  if (lookup) {
    const requestKey = req.query.request_key;
    if (!isGroupCollectionRequestKey(requestKey)) {
      return groupApiError(
        res,
        400,
        "La clave de operación del recibo es inválida.",
        {
          code: "GROUP_RECEIPT_REQUEST_KEY_INVALID",
        },
      );
    }
    try {
      const response = await prisma.$transaction(async (tx) => {
        const attempt = await findGroupCollectionAttempt(
          tx,
          ctx,
          "receipt",
          requestKey,
        );
        return attempt && replayReceipt(tx, attempt, true);
      }, GROUP_COLLECTION_TRANSACTION_OPTIONS);
      if (response) return res.status(response.status).json(response.result);
      return groupApiError(
        res,
        404,
        "No encontramos un cobro con ese identificador.",
        {
          code: "GROUP_COLLECTION_REQUEST_NOT_FOUND",
        },
      );
    } catch (error) {
      if (isGroupFinanceRequestError(error)) {
        return groupApiError(res, error.status, error.message, {
          code: error.code,
          solution: error.solution,
        });
      }
      throw error;
    }
  }

  const passengerId = parseOptionalPositiveInt(
    Array.isArray(req.query.passengerId)
      ? req.query.passengerId[0]
      : req.query.passengerId,
  );
  const scope = parseScopeFilter(
    Array.isArray(req.query.scope) ? req.query.scope[0] : req.query.scope,
  );
  if (!scope) {
    return groupApiError(res, 400, "El scope financiero es inválido.", {
      code: "GROUP_FINANCE_SCOPE_INVALID",
    });
  }

  const filters: Prisma.Sql[] = [
    Prisma.sql`r."id_agency" = ${ctx.auth.id_agency}`,
    Prisma.sql`r."travel_group_id" = ${ctx.group.id_travel_group}`,
  ];
  if (passengerId) {
    filters.push(Prisma.sql`r."travel_group_passenger_id" = ${passengerId}`);
  }
  if (scope.departureId === null) {
    filters.push(Prisma.sql`r."travel_group_departure_id" IS NULL`);
  } else if (typeof scope.departureId === "number") {
    filters.push(
      Prisma.sql`r."travel_group_departure_id" = ${scope.departureId}`,
    );
  }
  const whereSql = Prisma.join(filters, " AND ");

  try {
    const [hasVerificationStatus, hasVerifiedAt, hasVerifiedBy] =
      await Promise.all([
        hasSchemaColumn("TravelGroupReceipt", "verification_status"),
        hasSchemaColumn("TravelGroupReceipt", "verified_at"),
        hasSchemaColumn("TravelGroupReceipt", "verified_by"),
      ]);
    const hasVerificationColumns =
      hasVerificationStatus && hasVerifiedAt && hasVerifiedBy;

    const verificationSelectSql = hasVerificationColumns
      ? Prisma.sql`
          COALESCE(r."verification_status", 'PENDING') AS "verification_status",
          r."verified_at",
          r."verified_by",
        `
      : Prisma.sql`
          NULL::TEXT AS "verification_status",
          NULL::TIMESTAMP AS "verified_at",
          NULL::INTEGER AS "verified_by",
        `;

    const rows = await prisma.$queryRaw<ReceiptRow[]>(Prisma.sql`
      SELECT
        r."id_travel_group_receipt",
        r."agency_travel_group_receipt_id",
        r."travel_group_departure_id",
        r."travel_group_passenger_id",
        r."client_id",
        r."issue_date",
        r."amount",
        r."amount_string",
        r."amount_currency",
        r."concept",
        r."currency",
        r."payment_method",
        r."payment_fee_amount",
        r."account",
        r."base_amount",
        r."base_currency",
        r."counter_amount",
        r."counter_currency",
        r."client_ids",
        r."service_refs",
        r."metadata",
        ${verificationSelectSql}
        tp."booking_id"
      FROM "TravelGroupReceipt" r
      LEFT JOIN "TravelGroupPassenger" tp
        ON tp."id_travel_group_passenger" = r."travel_group_passenger_id"
      WHERE ${whereSql}
      ORDER BY r."issue_date" DESC, r."id_travel_group_receipt" DESC
    `);

    return res.status(200).json({
      success: true,
      receipts: rows.map((row) =>
        buildReceiptResponse(row, hasVerificationColumns),
      ),
    });
  } catch (error) {
    if (isMissingGroupFinanceTableError(error)) {
      return res.status(200).json({
        success: true,
        receipts: [],
        schema_ready: false,
      });
    }
    console.error("[groups][finance][receipts][GET]", error);
    return groupApiError(
      res,
      500,
      "No pudimos cargar los recibos de la grupal.",
      {
        code: "GROUP_FINANCE_RECEIPTS_LIST_ERROR",
        solution: "Reintentá en unos segundos.",
      },
    );
  }
}

async function handlePost(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireGroupFinanceContext(req, res, {
    write: true,
    operation: "receipts",
  });
  if (!ctx) return;
  if (!req.body || typeof req.body !== "object") {
    return groupApiError(res, 400, "Body inválido o vacío.", {
      code: "GROUP_FINANCE_BODY_INVALID",
    });
  }

  const body = req.body as {
    passengerId?: unknown;
    clientIds?: unknown;
    serviceIds?: unknown;
    serviceAllocations?: unknown;
    service_allocations?: unknown;
    payments?: unknown;
    concept?: unknown;
    amount?: unknown;
    amountString?: unknown;
    amountCurrency?: unknown;
    issue_date?: unknown;
    payment_fee_amount?: unknown;
    payment_method?: unknown;
    account?: unknown;
    currency?: unknown;
    base_amount?: unknown;
    base_currency?: unknown;
    counter_amount?: unknown;
    counter_currency?: unknown;
    pdf_items?: unknown;
    request_key?: unknown;
    pendingPaymentIds?: unknown;
  };

  const requestKey = isGroupCollectionRequestKey(body.request_key)
    ? body.request_key
    : null;
  if (body.request_key != null && !requestKey) {
    return groupApiError(
      res,
      400,
      "La clave de operación del recibo es inválida.",
      {
        code: "GROUP_RECEIPT_REQUEST_KEY_INVALID",
      },
    );
  }
  const requestHash = requestKey
    ? hashGroupCollectionRequest(body, "receipt")
    : null;
  const [hasVerificationStatus, hasVerifiedAt, hasVerifiedBy] =
    await Promise.all([
      hasSchemaColumn("TravelGroupReceipt", "verification_status"),
      hasSchemaColumn("TravelGroupReceipt", "verified_at"),
      hasSchemaColumn("TravelGroupReceipt", "verified_by"),
    ]);
  const hasVerificationColumns =
    hasVerificationStatus && hasVerifiedAt && hasVerifiedBy;

  try {
    const response = await prisma.$transaction(async (tx) => {
      if (requestKey && requestHash) {
        const attempt = await findGroupCollectionAttempt(
          tx,
          ctx,
          "receipt",
          requestKey,
          requestHash,
        );
        if (attempt) return replayReceipt(tx, attempt, false);
      }
      const passengerId = parseOptionalPositiveInt(body.passengerId);
      if (!passengerId) {
        throw new GroupFinanceRequestError({
          status: 400,
          code: "GROUP_FINANCE_PASSENGER_INVALID",
          message: "Pasajero inválido para crear el recibo.",
        });
      }

      const passenger = await tx.travelGroupPassenger.findFirst({
        where: {
          id_agency: ctx.auth.id_agency,
          travel_group_id: ctx.group.id_travel_group,
          id_travel_group_passenger: passengerId,
        },
        select: {
          id_travel_group_passenger: true,
          travel_group_departure_id: true,
          client_id: true,
          booking_id: true,
          metadata: true,
        },
      });
      if (!passenger) {
        throw new GroupFinanceRequestError({
          status: 404,
          code: "GROUP_FINANCE_PASSENGER_NOT_FOUND",
          message: "Pasajero no encontrado en esta grupal.",
        });
      }

      const conceptRaw =
        typeof body.concept === "string"
          ? body.concept.trim().slice(0, 300)
          : "";
      const concept = conceptRaw || "Cobro de grupal";

      const amount = toDecimal(Number(body.amount)).toDecimalPlaces(2);
      if (amount.lte(0)) {
        throw new GroupFinanceRequestError({
          status: 400,
          code: "GROUP_FINANCE_AMOUNT_INVALID",
          message: "El monto del recibo debe ser mayor a cero.",
        });
      }

      const issueDate = parseDateInput(body.issue_date) ?? new Date();
      const amountCurrency = normalizeCurrencyCode(body.amountCurrency);
      const amountString =
        typeof body.amountString === "string" && body.amountString.trim()
          ? body.amountString.trim().slice(0, 300)
          : "";
      const paymentFeeAmount =
        body.payment_fee_amount === null ||
        body.payment_fee_amount === undefined ||
        body.payment_fee_amount === ""
          ? null
          : toDecimal(Number(body.payment_fee_amount)).toDecimalPlaces(2);
      const paymentMethod =
        typeof body.payment_method === "string" && body.payment_method.trim()
          ? body.payment_method.trim().slice(0, 120)
          : null;
      const account =
        typeof body.account === "string" && body.account.trim()
          ? body.account.trim().slice(0, 180)
          : null;
      const currency =
        typeof body.currency === "string" && body.currency.trim()
          ? body.currency.trim().slice(0, 120)
          : amountCurrency;

      const baseAmount =
        body.base_amount === null ||
        body.base_amount === undefined ||
        body.base_amount === ""
          ? null
          : toDecimal(Number(body.base_amount)).toDecimalPlaces(2);
      const baseCurrency =
        typeof body.base_currency === "string" && body.base_currency.trim()
          ? normalizeCurrencyCode(body.base_currency)
          : null;
      const counterAmount =
        body.counter_amount === null ||
        body.counter_amount === undefined ||
        body.counter_amount === ""
          ? null
          : toDecimal(Number(body.counter_amount)).toDecimalPlaces(2);
      const counterCurrency =
        typeof body.counter_currency === "string" &&
        body.counter_currency.trim()
          ? normalizeCurrencyCode(body.counter_currency)
          : null;

      const clientIds = Array.isArray(body.clientIds)
        ? body.clientIds
            .map((item) => parseOptionalPositiveInt(item))
            .filter((item): item is number => !!item)
        : [];
      const serviceIds = Array.isArray(body.serviceIds)
        ? body.serviceIds
            .map((item) => parseOptionalPositiveInt(item))
            .filter((item): item is number => !!item)
        : [];
      const hasPayments = Object.prototype.hasOwnProperty.call(
        body,
        "payments",
      );
      if (hasPayments && !Array.isArray(body.payments)) {
        throw new GroupFinanceRequestError({
          status: 400,
          code: "GROUP_FINANCE_RECEIPT_PAYMENTS_INVALID",
          message: "payments inválidos.",
        });
      }
      const normalizedPayments = normalizeGroupReceiptStoredPayments(
        Array.isArray(body.payments) ? body.payments : [],
      );
      const pdfItems = normalizeGroupReceiptPdfItems(body.pdf_items);
      if (
        hasPayments &&
        Array.isArray(body.payments) &&
        body.payments.length > 0 &&
        normalizedPayments.length === 0
      ) {
        throw new GroupFinanceRequestError({
          status: 400,
          code: "GROUP_FINANCE_RECEIPT_PAYMENTS_INVALID_LINES",
          message:
            "payments inválidos: cada línea debe incluir un monto o fee válido.",
        });
      }

      const finalClientIds =
        clientIds.length > 0
          ? Array.from(new Set(clientIds))
          : passenger.client_id
            ? [passenger.client_id]
            : [];
      if (finalClientIds.length === 0) {
        throw new GroupFinanceRequestError({
          status: 400,
          code: "GROUP_FINANCE_CLIENT_REQUIRED",
          message: "No encontramos clientes para el recibo.",
        });
      }

      let finalServiceIds = Array.from(new Set(serviceIds));

      const { payments, postings } = await resolveReceiptOperatorCredit(tx, {
        agencyId: ctx.auth.id_agency,
        payments: normalizedPayments,
        paymentMethod,
      });
      if (postings.size && !requestKey) {
        throw new GroupFinanceRequestError({
          status: 400,
          code: "GROUP_RECEIPT_REQUEST_KEY_REQUIRED",
          message:
            "Falta la clave de operación para el recibo con crédito de operador.",
        });
      }
      await validateGroupReceiptReferences(tx, {
        agencyId: ctx.auth.id_agency,
        clientIds: finalClientIds,
        payments,
      });
      const pendingPaymentIds = body.pendingPaymentIds;
      if (
        pendingPaymentIds !== undefined &&
        (!Array.isArray(pendingPaymentIds) ||
          pendingPaymentIds.some((id) => !Number.isSafeInteger(id) || id <= 0))
      ) {
        throw new GroupFinanceRequestError({
          status: 400,
          code: "GROUP_FINANCE_PAYMENT_SELECTION_INVALID",
          message: "La selección de cuotas del recibo es inválida.",
        });
      }
      const settlement = {
        idAgency: ctx.auth.id_agency,
        groupId: ctx.group.id_travel_group,
        passengerId: passenger.id_travel_group_passenger,
        clientIds: finalClientIds,
        amount,
        amountCurrency,
        paymentFeeAmount,
        baseAmount,
        baseCurrency,
        payments,
      };
      // Fix the intended installments before debt validation waits on the passenger lock.
      const plannedPaymentIds = await planGroupReceiptClientPayments(
        tx,
        settlement,
        pendingPaymentIds,
      );
      const validation = await validateGroupReceiptDebtForPassenger(tx, {
        agencyId: ctx.auth.id_agency,
        groupId: ctx.group.id_travel_group,
        passenger: {
          id: passenger.id_travel_group_passenger,
          departureId: passenger.travel_group_departure_id,
          metadata: passenger.metadata,
        },
        selectedServiceIds: finalServiceIds,
        currentReceipt: {
          amount: toAmountNumber(amount),
          amountCurrency,
          paymentFeeAmount: paymentFeeAmount
            ? toAmountNumber(paymentFeeAmount)
            : 0,
          baseAmount: baseAmount ? toAmountNumber(baseAmount) : null,
          baseCurrency,
          payments,
        },
      });
      if (!validation.ok) {
        throw new GroupFinanceRequestError({
          status: validation.status,
          code: validation.code,
          message: validation.message,
        });
      }
      finalServiceIds = validation.normalizedServiceIds;
      const allocations = await resolveGroupReceiptServiceAllocations(tx, {
        agencyId: ctx.auth.id_agency,
        groupId: ctx.group.id_travel_group,
        passengerId: passenger.id_travel_group_passenger,
        selectedServiceIds: finalServiceIds,
        raw: Object.prototype.hasOwnProperty.call(body, "serviceAllocations")
          ? body.serviceAllocations
          : Object.prototype.hasOwnProperty.call(body, "service_allocations")
            ? body.service_allocations
            : [],
        receipt: {
          amount: toAmountNumber(amount),
          amount_currency: amountCurrency,
          payment_fee_amount: toAmountNumber(paymentFeeAmount),
          base_amount: baseAmount == null ? null : toAmountNumber(baseAmount),
          base_currency: baseCurrency,
          payments,
        },
      });
      const metadata = {
        ...withGroupReceiptPdfItemsInMetadata(
          withGroupReceiptPaymentsInMetadata({}, payments),
          pdfItems,
        ),
        operator_credit_version: 1,
        service_allocations_version: 1,
        service_allocations: allocations,
      };

      const agencyReceiptId = await getNextAgencyCounter(
        tx,
        ctx.auth.id_agency,
        "travel_group_receipt",
      );
      const rows = await tx.$queryRaw<ReceiptRow[]>(Prisma.sql`
      INSERT INTO "TravelGroupReceipt" (
        "agency_travel_group_receipt_id",
        "id_agency",
        "travel_group_id",
        "travel_group_departure_id",
        "travel_group_passenger_id",
        "client_id",
        "issue_date",
        "amount",
        "amount_string",
        "amount_currency",
        "concept",
        "currency",
        "payment_method",
        "payment_fee_amount",
        "account",
        "base_amount",
        "base_currency",
        "counter_amount",
        "counter_currency",
        "client_ids",
        "service_refs",
        "metadata",
        "updated_at"
      ) VALUES (
        ${agencyReceiptId},
        ${ctx.auth.id_agency},
        ${ctx.group.id_travel_group},
        ${passenger.travel_group_departure_id},
        ${passenger.id_travel_group_passenger},
        ${finalClientIds[0]},
        ${issueDate},
        ${amount},
        ${amountString},
        ${amountCurrency},
        ${concept},
        ${currency},
        ${paymentMethod},
        ${paymentFeeAmount},
        ${account},
        ${baseAmount},
        ${baseCurrency},
        ${counterAmount},
        ${counterCurrency},
        ${finalClientIds},
        ${finalServiceIds},
        ${metadata}::jsonb,
        NOW()
      )
      RETURNING
        "id_travel_group_receipt",
        "agency_travel_group_receipt_id",
        "travel_group_departure_id",
        "travel_group_passenger_id",
        "client_id",
        "issue_date",
        "amount",
        "amount_string",
        "amount_currency",
        "concept",
        "currency",
        "payment_method",
        "payment_fee_amount",
        "account",
        "base_amount",
        "base_currency",
        "counter_amount",
        "counter_currency",
        "client_ids",
        "service_refs",
        "metadata",
        ${
          hasVerificationColumns
            ? Prisma.sql`COALESCE("verification_status", 'PENDING') AS "verification_status", "verified_at", "verified_by",`
            : Prisma.sql`NULL::TEXT AS "verification_status", NULL::TIMESTAMP AS "verified_at", NULL::INTEGER AS "verified_by",`
        }
        ${passenger.booking_id}::INTEGER AS "booking_id"
    `);
      const createdReceipt = rows[0];
      await settleGroupReceiptClientPayments(tx, {
        ...settlement,
        plannedPaymentIds,
        receiptId: createdReceipt.id_travel_group_receipt,
        issueDate,
        paidByUserId: ctx.auth.id_user,
      });
      await syncReceiptOperatorCredit(tx, {
        auth: ctx.auth,
        receiptId: createdReceipt.id_travel_group_receipt,
        receipt: { number: agencyReceiptId, concept, issueDate, postings },
      });
      const result = {
        success: true,
        receipt: buildReceiptResponse(createdReceipt, hasVerificationColumns),
      };
      if (requestKey && requestHash) {
        await saveGroupCollectionAttempt(tx, ctx, {
          operation: "receipt",
          requestKey,
          requestHash,
          requiresOperatorCredit: postings.size > 0,
          receiptIds: [createdReceipt.id_travel_group_receipt],
          result,
        });
      }
      return { status: 201, result };
    }, GROUP_COLLECTION_TRANSACTION_OPTIONS);
    return res.status(response.status).json(response.result);
  } catch (error) {
    if (isGroupFinanceRequestError(error)) {
      return groupApiError(res, error.status, error.message, {
        code: error.code,
        solution: error.solution,
      });
    }
    throw error;
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method === "GET") return handleGet(req, res);
  if (req.method === "POST") return handlePost(req, res);
  res.setHeader("Allow", ["GET", "POST"]);
  return res.status(405).end(`Method ${req.method} Not Allowed`);
}
