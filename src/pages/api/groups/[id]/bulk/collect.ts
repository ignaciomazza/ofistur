import { rejectUnpostedClientCredit } from "@/services/groups/receiptOperatorCredit";
import { isClientCreditMethodName } from "@/utils/receipts/creditMethods";
import type { NextApiRequest, NextApiResponse } from "next";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getNextAgencyCounter } from "@/lib/agencyCounters";
import {
  isLockedGroupStatus,
  parseOptionalString,
  toDistinctPositiveInts,
} from "@/lib/groups/apiShared";
import {
  requireGroupFinanceContext,
  type GroupFinanceContext,
} from "@/lib/groups/financeShared";
import {
  GROUP_COLLECTION_TRANSACTION_OPTIONS,
  findGroupCollectionAttempt,
  hashGroupCollectionRequest,
  isGroupCollectionRequestKey,
  reversedGroupCollectionReceiptIds,
  saveGroupCollectionAttempt,
} from "@/services/groups/collectionAttempts";
import { groupApiError } from "@/lib/groups/apiErrors";
import {
  isGroupPaymentInstallment,
  isGroupServiceAssignment,
} from "@/lib/groups/clientPaymentRecordType";
import {
  GroupFinanceRequestError,
  isGroupFinanceRequestError,
  lockGroupInventoryServiceIds,
  lockGroupPassenger,
} from "@/lib/groups/groupFinanceMutationGuards";
import { validateGroupReceiptDebtForPassenger } from "@/lib/groups/groupReceiptDebtContext";
import { isOperatorCreditMethodName } from "@/lib/groups/groupReceiptMetadata";

type Body = {
  request_key?: unknown;
  requestKey?: unknown;
  paymentIds?: unknown;
  passengerIds?: unknown;
  createReceipts?: unknown;
  issue_date?: unknown;
  concept?: unknown;
  amountString?: unknown;
  payment_fee_amount?: unknown;
  payment_method_id?: unknown;
  account_id?: unknown;
};

type GroupPaymentRow = {
  id_travel_group_client_payment: number;
  travel_group_passenger_id: number;
  travel_group_departure_id: number | null;
  client_id: number;
  service_ref: string | null;
  amount: Prisma.Decimal;
  currency: string;
  status: string;
  concept: string | null;
  status_reason: string | null;
  metadata: unknown;
};

function parseDate(value: unknown): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const ymd = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    return new Date(
      Number(ymd[1]),
      Number(ymd[2]) - 1,
      Number(ymd[3]),
      0,
      0,
      0,
      0,
    );
  }
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : undefined;
}

function toPositiveInt(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.trunc(n);
}

function toServiceIds(items: GroupPaymentRow[]): number[] {
  const unique = new Set<number>();
  for (const item of items) {
    const serviceId = Number(String(item.service_ref ?? "").trim());
    if (Number.isFinite(serviceId) && serviceId > 0) unique.add(serviceId);
  }
  return Array.from(unique);
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const lookupOnly = req.method === "GET";
  if (lookupOnly) res.setHeader("Cache-Control", "private, no-store");
  if (!lookupOnly && req.method !== "POST") {
    res.setHeader("Allow", ["GET", "POST"]);
    return groupApiError(res, 405, "Método no permitido para esta ruta.", {
      code: "METHOD_NOT_ALLOWED",
    });
  }
  const ctx = await requireGroupFinanceContext(req, res, {
    write: !lookupOnly,
    operation: "receipts",
  });
  if (!ctx) return;

  const body = (req.body ?? {}) as Body;
  const keys = lookupOnly ? req.query : body;
  const rawKey = keys.request_key ?? keys.requestKey;
  const requestKey = isGroupCollectionRequestKey(rawKey) ? rawKey : null;
  if (
    ((lookupOnly || rawKey != null) && !requestKey) ||
    (keys.request_key != null &&
      keys.requestKey != null &&
      keys.request_key !== keys.requestKey)
  ) {
    return groupApiError(
      res,
      400,
      "La clave de operación del lote es inválida.",
      {
        code: "GROUP_COLLECT_REQUEST_KEY_INVALID",
      },
    );
  }
  const requestHash =
    requestKey && !lookupOnly
      ? hashGroupCollectionRequest(body, "bulk")
      : undefined;

  try {
    const result = await prisma.$transaction(async (tx) => {
      if (requestKey) {
        const attempt = await findGroupCollectionAttempt(
          tx,
          ctx,
          "bulk",
          requestKey,
          requestHash,
        );
        if (attempt) {
          const result = attempt.result;
          if (!result || typeof result !== "object" || Array.isArray(result)) {
            throw new Error("Falta el resultado del cobro en lote.");
          }
          const reversedIds = await reversedGroupCollectionReceiptIds(
            tx,
            attempt,
          );
          return reversedIds.length
            ? { ...result, reversed_receipt_ids: reversedIds }
            : result;
        }
      }
      const result = await collect(tx, ctx, body);
      if (requestKey && requestHash) {
        await saveGroupCollectionAttempt(tx, ctx, {
          operation: "bulk",
          requestKey,
          requestHash,
          requiresOperatorCredit: false,
          receiptIds: result.buckets.flatMap((bucket) =>
            bucket.receipt_id == null ? [] : [bucket.receipt_id],
          ),
          result,
        });
      }
      return result;
    }, GROUP_COLLECTION_TRANSACTION_OPTIONS);
    return res.status(200).json(result);
  } catch (error) {
    if (isGroupFinanceRequestError(error)) {
      return groupApiError(res, error.status, error.message, {
        code: error.code,
        solution: error.solution,
      });
    }
    console.error("[groups][bulk][collect]", error);
    return groupApiError(res, 500, "No pudimos procesar el cobro en lote.", {
      code: "GROUP_COLLECT_ERROR",
      solution: "Reintentá en unos segundos.",
    });
  }
}

async function collect(
  tx: Prisma.TransactionClient,
  { auth, group }: GroupFinanceContext,
  body: Body,
) {
  const [current] = await tx.$queryRaw<Array<{ status: string; name: string }>>`
    SELECT "status", "name" FROM "TravelGroup"
    WHERE "id_travel_group" = ${group.id_travel_group} AND "id_agency" = ${auth.id_agency}
    FOR SHARE
  `;
  if (!current) {
    throw new GroupFinanceRequestError({
      status: 404,
      code: "GROUP_NOT_FOUND",
      message: "No encontramos la grupal solicitada.",
    });
  }
  if (isLockedGroupStatus(current.status)) {
    throw new GroupFinanceRequestError({
      status: 409,
      message: "No se pueden cobrar pagos en grupales cerradas o canceladas.",
      code: "GROUP_LOCKED",
      solution: "Cambiá el estado de la grupal antes de cobrar.",
    });
  }

  const paymentIdsFromBody = toDistinctPositiveInts(body.paymentIds);
  const passengerIdsFromBody = toDistinctPositiveInts(body.passengerIds);

  const createReceipts = body.createReceipts !== false;
  const issueDate = parseDate(body.issue_date);
  if (issueDate === undefined) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "La fecha de emisión es inválida.",
      code: "GROUP_COLLECT_ISSUE_DATE_INVALID",
      solution: "Ingresá una fecha válida con formato AAAA-MM-DD.",
    });
  }
  const concept =
    parseOptionalString(body.concept, 200) ??
    `Cobro masivo grupal ${current.name}`;
  const amountString =
    parseOptionalString(body.amountString, 200) ?? "COBRO MASIVO";

  const paymentMethodId = toPositiveInt(body.payment_method_id);
  if (createReceipts && !paymentMethodId) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "Para emitir recibos masivos debés indicar un método de cobro.",
      code: "GROUP_COLLECT_METHOD_REQUIRED",
      solution: "Elegí un método de pago y volvé a intentar.",
    });
  }
  const accountId = toPositiveInt(body.account_id);

  const feeAmountRaw =
    body.payment_fee_amount == null || body.payment_fee_amount === ""
      ? null
      : Number(String(body.payment_fee_amount).replace(",", "."));
  if (
    feeAmountRaw != null &&
    (!Number.isFinite(feeAmountRaw) || feeAmountRaw < 0)
  ) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "El costo adicional del cobro es inválido.",
      code: "GROUP_COLLECT_FEE_INVALID",
      solution: "Ingresá un valor numérico mayor o igual a 0.",
    });
  }

  const [paymentMethod, account] = await Promise.all([
    paymentMethodId
      ? tx.financePaymentMethod.findFirst({
          where: {
            id_method: paymentMethodId,
            id_agency: auth.id_agency,
          },
          select: { id_method: true, name: true },
        })
      : Promise.resolve(null),
    accountId
      ? tx.financeAccount.findFirst({
          where: {
            id_account: accountId,
            id_agency: auth.id_agency,
          },
          select: { id_account: true, name: true },
        })
      : Promise.resolve(null),
  ]);

  if (paymentMethodId && !paymentMethod) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "El método de cobro indicado es inválido.",
      code: "GROUP_COLLECT_METHOD_INVALID",
      solution: "Seleccioná un método de cobro válido de tu agencia.",
    });
  }
  if (createReceipts && isClientCreditMethodName(paymentMethod?.name ?? ""))
    rejectUnpostedClientCredit();
  if (isOperatorCreditMethodName(paymentMethod?.name)) {
    throw new GroupFinanceRequestError({
      status: 400,
      message:
        "Cargá el crédito de operador en un recibo individual para elegir su cuenta.",
      code: "GROUP_COLLECT_OPERATOR_CREDIT_ACCOUNT_REQUIRED",
    });
  }
  if (accountId && !account) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "La cuenta indicada es inválida.",
      code: "GROUP_COLLECT_ACCOUNT_INVALID",
      solution: "Seleccioná una cuenta válida de tu agencia.",
    });
  }

  let paymentIds = paymentIdsFromBody;
  if (paymentIds.length === 0 && passengerIdsFromBody.length > 0) {
    const passengers = await tx.travelGroupPassenger.findMany({
      where: {
        id_agency: auth.id_agency,
        travel_group_id: group.id_travel_group,
        id_travel_group_passenger: { in: passengerIdsFromBody },
      },
      select: { id_travel_group_passenger: true },
    });
    if (passengers.length === 0) {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "No se encontraron pasajeros válidos para cobrar.",
        code: "GROUP_COLLECT_PASSENGERS_INVALID",
        solution: "Seleccioná pasajeros de esta grupal y volvé a intentar.",
      });
    }

    const pending = await tx.travelGroupClientPayment.findMany({
      where: {
        id_agency: auth.id_agency,
        travel_group_id: group.id_travel_group,
        status: "PENDIENTE",
        travel_group_passenger_id: {
          in: passengers.map((item) => item.id_travel_group_passenger),
        },
      },
      select: {
        id_travel_group_client_payment: true,
        concept: true,
        status_reason: true,
        metadata: true,
      },
    });
    paymentIds = pending
      .filter(isGroupPaymentInstallment)
      .map((item) => item.id_travel_group_client_payment);
  }

  if (paymentIds.length === 0) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "No encontramos cuotas pendientes para cobrar.",
      code: "GROUP_COLLECT_EMPTY",
      solution:
        "Seleccioná pasajeros con cuotas pendientes o indicá pagos válidos.",
    });
  }

  const payments = await tx.travelGroupClientPayment.findMany({
    where: {
      id_agency: auth.id_agency,
      id_travel_group_client_payment: { in: paymentIds },
    },
    orderBy: { id_travel_group_client_payment: "asc" },
    select: {
      id_travel_group_client_payment: true,
      travel_group_passenger_id: true,
      travel_group_departure_id: true,
      client_id: true,
      service_ref: true,
      amount: true,
      currency: true,
      status: true,
      travel_group_id: true,
      concept: true,
      status_reason: true,
      metadata: true,
    },
  });
  if (payments.length !== paymentIds.length) {
    throw new GroupFinanceRequestError({
      status: 404,
      message: "Alguno de los pagos seleccionados no existe.",
      code: "GROUP_COLLECT_PAYMENT_NOT_FOUND",
      solution: "Refrescá la pantalla y volvé a seleccionar los pagos.",
    });
  }
  if (payments.some(isGroupServiceAssignment)) {
    throw new GroupFinanceRequestError({
      status: 400,
      message:
        "La selección incluye asignaciones de servicios que no son cuotas.",
      code: "GROUP_COLLECT_INCLUDES_SERVICE_ASSIGNMENT",
      solution: "Refrescá la lista y seleccioná únicamente cuotas pendientes.",
    });
  }

  for (const payment of payments) {
    if (payment.travel_group_id !== group.id_travel_group) {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "Hay pagos que no pertenecen a la grupal indicada.",
        code: "GROUP_COLLECT_PAYMENT_SCOPE_INVALID",
        solution: "Seleccioná únicamente pagos de esta grupal.",
      });
    }
    if (payment.status !== "PENDIENTE") {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "Solo se pueden cobrar cuotas en estado pendiente.",
        code: "GROUP_COLLECT_PAYMENT_STATUS_INVALID",
        solution: "Quitá pagos ya cobrados o cancelados de la selección.",
      });
    }
  }

  const buckets = new Map<
    string,
    {
      travel_group_passenger_id: number;
      travel_group_departure_id: number | null;
      client_id: number;
      currency: string;
      payments: GroupPaymentRow[];
    }
  >();

  for (const payment of payments) {
    const key = `${payment.travel_group_passenger_id}::${payment.client_id}::${payment.currency}`;
    const current = buckets.get(key);
    if (!current) {
      buckets.set(key, {
        travel_group_passenger_id: payment.travel_group_passenger_id,
        travel_group_departure_id: payment.travel_group_departure_id,
        client_id: payment.client_id,
        currency: payment.currency,
        payments: [payment],
      });
    } else {
      current.payments.push(payment);
    }
  }

  const now = new Date();
  const paidAt = issueDate ?? now;
  let settledCount = 0;
  const receiptsCreated: Array<{
    travel_group_passenger_id: number;
    client_id: number;
    currency: string;
    receipt_id: number | null;
    payment_ids: number[];
  }> = [];
  const orderedBuckets = Array.from(buckets.values()).sort((a, b) => {
    if (a.travel_group_passenger_id !== b.travel_group_passenger_id) {
      return a.travel_group_passenger_id - b.travel_group_passenger_id;
    }
    if (a.client_id !== b.client_id) return a.client_id - b.client_id;
    return a.currency.localeCompare(b.currency);
  });

  const passengerIds = [
    ...new Set(
      orderedBuckets.map((bucket) => bucket.travel_group_passenger_id),
    ),
  ];
  for (const passengerId of passengerIds) {
    await lockGroupPassenger(tx, {
      agencyId: auth.id_agency,
      groupId: group.id_travel_group,
      passengerId,
    });
  }
  const groupScope = {
    id_agency: auth.id_agency,
    travel_group_id: group.id_travel_group,
  };
  const stillPending = await tx.travelGroupClientPayment.count({
    where: {
      ...groupScope,
      id_travel_group_client_payment: { in: paymentIds },
      status: "PENDIENTE",
      receipt_id: null,
    },
  });
  if (stillPending !== payments.length) {
    throw new GroupFinanceRequestError({
      status: 409,
      code: "GROUP_COLLECT_PAYMENT_ALREADY_SETTLED",
      message: "Alguna cuota seleccionada ya fue cobrada o cambió.",
      solution: "Refrescá la grupal y revisá los recibos antes de reintentar.",
    });
  }
  const selectedServiceIds = toServiceIds(payments);
  if (createReceipts) {
    const assignedRows = await tx.travelGroupClientPayment.findMany({
      where: {
        ...groupScope,
        travel_group_passenger_id: { in: passengerIds },
        status: { not: "CANCELADA" },
      },
      select: {
        service_ref: true,
        concept: true,
        status_reason: true,
        metadata: true,
      },
    });
    // Lock the combined inventory in one order before any bucket advances the receipt counter.
    await lockGroupInventoryServiceIds(tx, {
      agencyId: auth.id_agency,
      groupId: group.id_travel_group,
      serviceIds: [
        ...selectedServiceIds,
        ...assignedRows
          .filter(isGroupServiceAssignment)
          .map((row) => Number(row.service_ref)),
      ],
      requireExisting: false,
    });
  }
  await lockGroupInventoryServiceIds(tx, {
    agencyId: auth.id_agency,
    groupId: group.id_travel_group,
    serviceIds: selectedServiceIds,
  });
  for (const bucket of orderedBuckets) {
    const serviceIds = toServiceIds(bucket.payments);
    const total = bucket.payments.reduce(
      (acc, payment) => acc.plus(payment.amount),
      new Prisma.Decimal(0),
    );

    let createdReceiptId: number | null = null;
    if (createReceipts) {
      const targetPassenger = await tx.travelGroupPassenger.findUniqueOrThrow({
        where: {
          id_travel_group_passenger: bucket.travel_group_passenger_id,
        },
        select: {
          id_travel_group_passenger: true,
          travel_group_departure_id: true,
          metadata: true,
        },
      });
      const validation = await validateGroupReceiptDebtForPassenger(tx, {
        agencyId: auth.id_agency,
        groupId: group.id_travel_group,
        passenger: {
          id: targetPassenger.id_travel_group_passenger,
          departureId: targetPassenger.travel_group_departure_id,
          metadata: targetPassenger.metadata,
        },
        selectedServiceIds: serviceIds,
        currentReceipt: {
          amount: Number(total.toString()),
          amountCurrency: bucket.currency,
          paymentFeeAmount: feeAmountRaw ?? 0,
          baseAmount: null,
          baseCurrency: null,
        },
      });
      if (!validation.ok) {
        throw new GroupFinanceRequestError({
          status: validation.status,
          code: validation.code,
          message: validation.message,
        });
      }
      const agencyReceiptId = await getNextAgencyCounter(
        tx,
        auth.id_agency,
        "travel_group_receipt",
      );
      const created = await tx.travelGroupReceipt.create({
        data: {
          agency_travel_group_receipt_id: agencyReceiptId,
          id_agency: auth.id_agency,
          travel_group_id: group.id_travel_group,
          travel_group_departure_id: bucket.travel_group_departure_id,
          travel_group_passenger_id: bucket.travel_group_passenger_id,
          client_id: bucket.client_id,
          issue_date: paidAt,
          amount: total,
          amount_string: amountString,
          amount_currency: bucket.currency,
          concept,
          currency: bucket.currency,
          payment_method: paymentMethod?.name ?? null,
          payment_fee_amount:
            feeAmountRaw == null ? null : new Prisma.Decimal(feeAmountRaw),
          account: account?.name ?? null,
          client_ids: [bucket.client_id],
          service_refs: validation.normalizedServiceIds,
          metadata: {
            operator_credit_version: 1,
            service_allocations_version: 1,
            service_allocations: [],
          },
        },
        select: { id_travel_group_receipt: true },
      });
      createdReceiptId = created.id_travel_group_receipt;
    }

    const updated = await tx.travelGroupClientPayment.updateMany({
      where: {
        id_agency: auth.id_agency,
        travel_group_id: group.id_travel_group,
        travel_group_passenger_id: bucket.travel_group_passenger_id,
        client_id: bucket.client_id,
        id_travel_group_client_payment: {
          in: bucket.payments.map(
            (item) => item.id_travel_group_client_payment,
          ),
        },
        status: "PENDIENTE",
        receipt_id: null,
      },
      data: {
        status: "PAGADA",
        paid_at: paidAt,
        paid_by: auth.id_user,
        receipt_id: createdReceiptId,
        status_reason: "Cobro masivo de grupal",
        updated_at: new Date(),
      },
    });
    if (updated.count !== bucket.payments.length) {
      throw new GroupFinanceRequestError({
        status: 409,
        code: "GROUP_COLLECT_PAYMENT_ALREADY_SETTLED",
        message: "Alguna cuota seleccionada ya fue cobrada.",
        solution:
          "Refrescá la grupal y revisá los recibos antes de reintentar.",
      });
    }

    settledCount += bucket.payments.length;
    receiptsCreated.push({
      travel_group_passenger_id: bucket.travel_group_passenger_id,
      client_id: bucket.client_id,
      currency: bucket.currency,
      receipt_id: createdReceiptId,
      payment_ids: bucket.payments.map(
        (item) => item.id_travel_group_client_payment,
      ),
    });
  }

  return {
    ok: true,
    settled_count: settledCount,
    receipts_count: receiptsCreated.filter((item) => item.receipt_id != null)
      .length,
    buckets: receiptsCreated,
  };
}
