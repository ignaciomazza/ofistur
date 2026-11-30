import type { NextApiRequest, NextApiResponse } from "next";
import { Prisma, type TravelGroupOperatorPayment } from "@prisma/client";
import prisma from "@/lib/prisma";
import { groupApiError } from "@/lib/groups/apiErrors";
import {
  normalizeCurrencyCode,
  type GroupFinanceContext,
  parseDateInput,
  parseOptionalPositiveInt,
  requireGroupFinanceContext,
  toAmountNumber,
  toDecimal,
} from "@/lib/groups/financeShared";
import { decodeInventoryServiceId } from "@/lib/groups/inventoryServiceRefs";
import {
  GROUP_OPERATOR_PAYMENT_TOLERANCE,
  asPayloadObject,
  getServiceRefsFromAllocations,
  hasDuplicatedServices,
  normalizeGroupOperatorExcessAction,
  normalizeGroupOperatorMissingAction,
  normalizeGroupOperatorPaymentLines,
  parseGroupOperatorPaymentAllocations,
  sumAssignedAmount,
} from "@/lib/groups/operatorPaymentsValidation";
import { getOperatorPaymentAllocatableAmount } from "@/utils/investments/allocations";
import {
  GroupFinanceRequestError,
  isGroupFinanceRequestError,
} from "@/lib/groups/groupFinanceMutationGuards";
import {
  describeGroupOperatorPaymentExcess,
  syncGroupOperatorPaymentExcess,
} from "@/services/groups/operatorPaymentExcess";

const hasOwn = (obj: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(obj, key);

type ExistingOperatorPayment = {
  id_travel_group_operator_payment: number;
  travel_group_departure_id: number | null;
  travel_group_passenger_id: number | null;
  operator_id: number | null;
  category: string;
  description: string;
  amount: Prisma.Decimal | number | string;
  currency: string;
  paid_at: Date | null;
  payment_method: string | null;
  account: string | null;
  base_amount: Prisma.Decimal | number | string | null;
  base_currency: string | null;
  counter_amount: Prisma.Decimal | number | string | null;
  counter_currency: string | null;
  service_refs: number[] | null;
  payload: Prisma.JsonValue | null;
  excess_managed: boolean;
  credited_amount: Prisma.Decimal | null;
  booking_id: number | null;
  operator_name: string | null;
};

function mapOperatorPaymentDetail(row: ExistingOperatorPayment) {
  const contextId = row.booking_id ?? null;
  const payload = asPayloadObject(row.payload);
  const allocations = parseGroupOperatorPaymentAllocations(payload.allocations);
  const payments = normalizeGroupOperatorPaymentLines(
    payload.payments,
    row.currency,
  );
  const excessAction =
    normalizeGroupOperatorExcessAction(payload.excess_action) ?? "carry";
  const missingAction =
    normalizeGroupOperatorMissingAction(
      payload.excess_missing_account_action,
    ) ?? "carry";
  const paymentFeeAmount = Number(payload.payment_fee_amount ?? 0);

  return {
    id_investment: row.id_travel_group_operator_payment,
    category: row.category,
    description: row.description,
    amount: toAmountNumber(row.amount),
    currency: normalizeCurrencyCode(row.currency),
    paid_at: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    operator_id: row.operator_id,
    operator: row.operator_id
      ? {
          id_operator: row.operator_id,
          name: row.operator_name ?? null,
        }
      : null,
    context_id: contextId,
    booking_id: contextId,
    context: contextId
      ? {
          id_context: contextId,
          agency_context_id: null,
        }
      : null,
    booking: contextId
      ? {
          id_booking: contextId,
          agency_booking_id: null,
        }
      : null,
    serviceIds: Array.isArray(row.service_refs) ? row.service_refs : [],
    payment_method: row.payment_method,
    account: row.account,
    base_amount:
      row.base_amount == null ? null : toAmountNumber(row.base_amount),
    base_currency: row.base_currency,
    counter_amount:
      row.counter_amount == null ? null : toAmountNumber(row.counter_amount),
    counter_currency: row.counter_currency,
    allocations,
    payments,
    payment_fee_amount: Number.isFinite(paymentFeeAmount)
      ? paymentFeeAmount
      : 0,
    excess_managed: row.excess_managed,
    excess: describeGroupOperatorPaymentExcess(row, row.credited_amount),
    excess_action: excessAction,
    excess_missing_account_action: missingAction,
  };
}

async function loadPayment(
  agencyId: number,
  groupId: number,
  paymentId: number,
): Promise<ExistingOperatorPayment | null> {
  const rows = await prisma.$queryRaw<ExistingOperatorPayment[]>(Prisma.sql`
    SELECT
      p."id_travel_group_operator_payment",
      p."travel_group_departure_id",
      p."travel_group_passenger_id",
      p."operator_id",
      p."category",
      p."description",
      p."amount",
      p."currency",
      p."paid_at",
      p."payment_method",
      p."account",
      p."base_amount",
      p."base_currency",
      p."counter_amount",
      p."counter_currency",
      p."service_refs",
      p."payload",
      p."excess_managed",
      excess."amount" AS "credited_amount",
      tp."booking_id",
      op."name" AS "operator_name"
    FROM "TravelGroupOperatorPayment" p
    LEFT JOIN "TravelGroupPassenger" tp
      ON tp."id_travel_group_passenger" = p."travel_group_passenger_id"
    LEFT JOIN "Operator" op
      ON op."id_operator" = p."operator_id"
      AND op."id_agency" = p."id_agency"
    LEFT JOIN "CreditEntry" excess
      ON excess."travel_group_operator_payment_id" = p."id_travel_group_operator_payment"
      AND excess."id_agency" = p."id_agency"
    WHERE p."id_travel_group_operator_payment" = ${paymentId}
      AND p."id_agency" = ${agencyId}
      AND p."travel_group_id" = ${groupId}
    LIMIT 1
  `);
  return rows[0] ?? null;
}

async function validateServicesConsistency(
  tx: Prisma.TransactionClient,
  args: {
    agencyId: number;
    groupId: number;
    departureId: number | null;
    operatorId: number | null;
    serviceRefs: number[];
  },
): Promise<{ ok: true } | { ok: false; message: string; code: string }> {
  if (args.serviceRefs.length === 0) return { ok: true };

  const realServiceIds = args.serviceRefs.filter(
    (id) => !decodeInventoryServiceId(id),
  );
  const inventoryIds = Array.from(
    new Set(
      args.serviceRefs
        .map((id) => decodeInventoryServiceId(id))
        .filter(
          (id): id is number =>
            typeof id === "number" && Number.isFinite(id) && id > 0,
        ),
    ),
  );

  if (realServiceIds.length > 0) {
    const serviceRows = await tx.service.findMany({
      where: {
        id_agency: args.agencyId,
        id_service: { in: realServiceIds },
      },
      select: {
        id_service: true,
        id_operator: true,
      },
    });
    const foundIds = new Set(serviceRows.map((row) => row.id_service));
    const missingServices = realServiceIds.filter((id) => !foundIds.has(id));
    if (missingServices.length > 0) {
      return {
        ok: false,
        message:
          "Algunos servicios asignados no existen o no pertenecen a la agencia.",
        code: "GROUP_FINANCE_ALLOCATION_SERVICE_NOT_FOUND",
      };
    }
    if (args.operatorId) {
      const mismatch = serviceRows.some(
        (row) =>
          Number.isFinite(row.id_operator) &&
          row.id_operator > 0 &&
          row.id_operator !== args.operatorId,
      );
      if (mismatch) {
        return {
          ok: false,
          message:
            "El operador del pago no coincide con los servicios seleccionados.",
          code: "GROUP_FINANCE_ALLOCATION_OPERATOR_MISMATCH",
        };
      }
    }
  }

  if (inventoryIds.length > 0) {
    const inventoryRows = await tx.travelGroupInventory.findMany({
      where: {
        id_agency: args.agencyId,
        travel_group_id: args.groupId,
        id_travel_group_inventory: { in: inventoryIds },
        ...(args.departureId === null
          ? { travel_group_departure_id: null }
          : typeof args.departureId === "number"
            ? {
                OR: [
                  { travel_group_departure_id: null },
                  { travel_group_departure_id: args.departureId },
                ],
              }
            : {}),
      },
      select: { id_travel_group_inventory: true },
    });
    if (inventoryRows.length !== inventoryIds.length) {
      return {
        ok: false,
        message:
          "Hay servicios de inventario fuera del contexto de la grupal/salida.",
        code: "GROUP_FINANCE_ALLOCATION_INVENTORY_SCOPE_MISMATCH",
      };
    }
  }

  return { ok: true };
}

function validateAllocations(args: {
  allocations: ReturnType<typeof parseGroupOperatorPaymentAllocations>;
  amountValue: number;
  paymentCurrency: string;
}): { ok: true } | { ok: false; message: string; code: string } {
  if (hasDuplicatedServices(args.allocations)) {
    return {
      ok: false,
      message: "No podés repetir servicios en las asignaciones.",
      code: "GROUP_FINANCE_ALLOCATIONS_DUPLICATED_SERVICE",
    };
  }
  for (const allocation of args.allocations) {
    if (
      !Number.isFinite(allocation.amount_payment) ||
      allocation.amount_payment < 0
    ) {
      return {
        ok: false,
        message: "Monto asignado inválido.",
        code: "GROUP_FINANCE_ALLOCATION_AMOUNT_INVALID",
      };
    }
    if (
      !Number.isFinite(allocation.amount_service) ||
      allocation.amount_service < 0
    ) {
      return {
        ok: false,
        message: "Monto por servicio inválido.",
        code: "GROUP_FINANCE_ALLOCATION_SERVICE_AMOUNT_INVALID",
      };
    }
    if (
      allocation.fx_rate != null &&
      (!Number.isFinite(allocation.fx_rate) || allocation.fx_rate <= 0)
    ) {
      return {
        ok: false,
        message: "Tipo de cambio inválido.",
        code: "GROUP_FINANCE_ALLOCATION_FX_INVALID",
      };
    }
    if (
      allocation.payment_currency &&
      normalizeCurrencyCode(allocation.payment_currency) !==
        args.paymentCurrency
    ) {
      return {
        ok: false,
        message:
          "La moneda de asignación debe coincidir con la moneda del pago.",
        code: "GROUP_FINANCE_ALLOCATION_PAYMENT_CURRENCY_MISMATCH",
      };
    }
  }
  const assignedTotal = sumAssignedAmount(args.allocations);
  if (assignedTotal - args.amountValue > GROUP_OPERATOR_PAYMENT_TOLERANCE) {
    return {
      ok: false,
      message: "El total asignado no puede superar el monto del pago.",
      code: "GROUP_FINANCE_ALLOCATIONS_ASSIGNED_EXCEEDS_AMOUNT",
    };
  }
  return { ok: true };
}

async function handleGet(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireGroupFinanceContext(req, res, {
    operation: "operator_payments",
  });
  if (!ctx) return;

  const paymentId = parseOptionalPositiveInt(
    Array.isArray(req.query.paymentId)
      ? req.query.paymentId[0]
      : req.query.paymentId,
  );
  if (!paymentId) {
    return groupApiError(res, 400, "El identificador del pago es inválido.", {
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_ID_INVALID",
    });
  }

  const row = await loadPayment(
    ctx.auth.id_agency,
    ctx.group.id_travel_group,
    paymentId,
  );
  if (!row) {
    return groupApiError(
      res,
      404,
      "No encontramos ese pago de operador en la grupal.",
      {
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_NOT_FOUND",
      },
    );
  }

  return res.status(200).json({
    success: true,
    item: mapOperatorPaymentDetail(row),
  });
}

async function lockPayment(
  tx: Prisma.TransactionClient,
  agencyId: number,
  groupId: number,
  paymentId: number,
) {
  const [payment] = await tx.$queryRaw<TravelGroupOperatorPayment[]>`
    SELECT * FROM "TravelGroupOperatorPayment"
    WHERE "id_travel_group_operator_payment" = ${paymentId}
      AND "id_agency" = ${agencyId}
      AND "travel_group_id" = ${groupId}
    FOR UPDATE
  `;
  if (!payment) {
    throw new GroupFinanceRequestError({
      status: 404,
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_NOT_FOUND",
      message: "No encontramos ese pago de operador en la grupal.",
    });
  }
  return payment;
}

async function updatePayment(
  tx: Prisma.TransactionClient,
  ctx: GroupFinanceContext,
  existing: TravelGroupOperatorPayment,
  body: Record<string, unknown>,
) {
  const payloadObject = asPayloadObject(existing.payload);
  const data: Prisma.TravelGroupOperatorPaymentUncheckedUpdateInput = {
    updated_at: new Date(),
  };
  let touched = false;
  let payloadTouched = false;

  if (hasOwn(body, "category")) {
    const raw = body.category;
    if (typeof raw !== "string" || !raw.trim()) {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "La categoría del pago es inválida.",
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_CATEGORY_INVALID",
      });
    }
    data.category = raw.trim().slice(0, 120);
    touched = true;
  }

  if (hasOwn(body, "description")) {
    const raw = body.description;
    if (typeof raw !== "string" || !raw.trim()) {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "La descripción del pago es inválida.",
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_DESCRIPTION_INVALID",
      });
    }
    data.description = raw.trim().slice(0, 500);
    touched = true;
  }

  if (hasOwn(body, "operator_id")) {
    const raw = body.operator_id;
    if (raw === null || raw === "") {
      data.operator_id = null;
    } else {
      const parsed = parseOptionalPositiveInt(raw);
      if (!parsed) {
        throw new GroupFinanceRequestError({
          status: 400,
          message: "El operador del pago es inválido.",
          code: "GROUP_FINANCE_OPERATOR_PAYMENT_OPERATOR_INVALID",
        });
      }
      data.operator_id = parsed;
    }
    touched = true;
  }

  if (hasOwn(body, "amount")) {
    const parsed = Number(body.amount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "El monto del pago es inválido.",
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_AMOUNT_INVALID",
      });
    }
    data.amount = toDecimal(parsed).toDecimalPlaces(2);
    touched = true;
  }

  if (hasOwn(body, "currency")) {
    const raw = body.currency;
    if (typeof raw !== "string" || !raw.trim()) {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "La moneda del pago es inválida.",
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_CURRENCY_INVALID",
      });
    }
    data.currency = normalizeCurrencyCode(raw);
    touched = true;
  }

  if (hasOwn(body, "paid_at")) {
    const raw = body.paid_at;
    if (raw === null || raw === "") {
      data.paid_at = null;
    } else {
      const parsed = parseDateInput(raw);
      if (!parsed) {
        throw new GroupFinanceRequestError({
          status: 400,
          message: "La fecha de pago es inválida.",
          code: "GROUP_FINANCE_OPERATOR_PAYMENT_PAID_AT_INVALID",
        });
      }
      data.paid_at = parsed;
    }
    touched = true;
  }

  if (hasOwn(body, "payment_method")) {
    const raw = body.payment_method;
    if (raw === null || raw === "") {
      data.payment_method = null;
    } else if (typeof raw === "string" && raw.trim()) {
      data.payment_method = raw.trim().slice(0, 120);
    } else {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "El método de pago es inválido.",
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_METHOD_INVALID",
      });
    }
    touched = true;
  }

  if (hasOwn(body, "account")) {
    const raw = body.account;
    if (raw === null || raw === "") {
      data.account = null;
    } else if (typeof raw === "string" && raw.trim()) {
      data.account = raw.trim().slice(0, 180);
    } else {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "La cuenta del pago es inválida.",
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_ACCOUNT_INVALID",
      });
    }
    touched = true;
  }

  if (hasOwn(body, "base_amount")) {
    const raw = body.base_amount;
    if (raw === null || raw === "") {
      data.base_amount = null;
    } else {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new GroupFinanceRequestError({
          status: 400,
          message: "El valor base del pago es inválido.",
          code: "GROUP_FINANCE_OPERATOR_PAYMENT_BASE_AMOUNT_INVALID",
        });
      }
      data.base_amount = toDecimal(parsed).toDecimalPlaces(2);
    }
    touched = true;
  }

  if (hasOwn(body, "counter_amount")) {
    const raw = body.counter_amount;
    if (raw === null || raw === "") {
      data.counter_amount = null;
    } else {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new GroupFinanceRequestError({
          status: 400,
          message: "El contravalor del pago es inválido.",
          code: "GROUP_FINANCE_OPERATOR_PAYMENT_COUNTER_AMOUNT_INVALID",
        });
      }
      data.counter_amount = toDecimal(parsed).toDecimalPlaces(2);
    }
    touched = true;
  }

  if (hasOwn(body, "base_currency")) {
    const raw = body.base_currency;
    if (raw === null || raw === "") {
      data.base_currency = null;
    } else if (typeof raw === "string" && raw.trim()) {
      data.base_currency = normalizeCurrencyCode(raw);
    } else {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "La moneda base es inválida.",
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_BASE_CURRENCY_INVALID",
      });
    }
    touched = true;
  }

  if (hasOwn(body, "counter_currency")) {
    const raw = body.counter_currency;
    if (raw === null || raw === "") {
      data.counter_currency = null;
    } else if (typeof raw === "string" && raw.trim()) {
      data.counter_currency = normalizeCurrencyCode(raw);
    } else {
      throw new GroupFinanceRequestError({
        status: 400,
        message: "La moneda de contravalor es inválida.",
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_COUNTER_CURRENCY_INVALID",
      });
    }
    touched = true;
  }

  const hasAllocations = hasOwn(body, "allocations");
  const hasPayments = hasOwn(body, "payments");
  const hasFee = hasOwn(body, "payment_fee_amount");
  const hasExcessAction = hasOwn(body, "excess_action");
  const hasMissingAction = hasOwn(body, "excess_missing_account_action");
  const reconcile = body.reconcile_excess === true;
  if (hasAllocations && !Array.isArray(body.allocations)) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "allocations inválidas",
      code: "GROUP_FINANCE_ALLOCATIONS_INVALID",
    });
  }
  if (hasPayments && !Array.isArray(body.payments)) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "payments inválidos.",
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_PAYMENTS_INVALID",
    });
  }

  const requestedAmountValue = hasOwn(body, "amount")
    ? Number(body.amount)
    : toAmountNumber(existing.amount);
  if (!Number.isFinite(requestedAmountValue) || requestedAmountValue <= 0) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "El monto del pago es inválido.",
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_AMOUNT_INVALID",
    });
  }

  const requestedCurrency = hasOwn(body, "currency")
    ? normalizeCurrencyCode(body.currency)
    : normalizeCurrencyCode(existing.currency);
  const nextOperatorId = hasOwn(body, "operator_id")
    ? data.operator_id == null
      ? null
      : Number(data.operator_id)
    : existing.operator_id;

  const storedPayments = normalizeGroupOperatorPaymentLines(
    payloadObject.payments,
    existing.currency,
  );
  const amountChanged =
    hasOwn(body, "amount") &&
    requestedAmountValue !== toAmountNumber(existing.amount);
  if (!hasPayments && amountChanged && storedPayments.length > 1) {
    throw new GroupFinanceRequestError({
      status: 400,
      message:
        "Para cambiar el importe, actualizá el detalle de las líneas de pago.",
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_LINES_REQUIRED",
    });
  }
  const payments = normalizeGroupOperatorPaymentLines(
    hasPayments
      ? body.payments
      : storedPayments.map((line, index) => ({
          ...line,
          ...(amountChanged && index === 0 && { amount: requestedAmountValue }),
          ...(hasOwn(body, "currency") && {
            payment_currency: requestedCurrency,
          }),
          ...(index === 0 &&
            hasOwn(body, "payment_method") &&
            data.payment_method != null && {
              payment_method: data.payment_method,
            }),
          ...(index === 0 &&
            hasOwn(body, "account") && { account: data.account }),
        })),
    requestedCurrency,
  );
  if (
    hasPayments &&
    Array.isArray(body.payments) &&
    body.payments.length > 0 &&
    payments.length === 0
  ) {
    throw new GroupFinanceRequestError({
      status: 400,
      message:
        "payments inválidos: cada línea debe incluir amount > 0 y payment_method.",
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_PAYMENTS_INVALID_LINES",
    });
  }
  const paymentCurrencies = Array.from(
    new Set(payments.map((line) => line.payment_currency).filter(Boolean)),
  );
  if (paymentCurrencies.length > 1) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "Todas las líneas de pago deben tener la misma moneda.",
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_PAYMENTS_MIXED_CURRENCY",
    });
  }
  const effectiveCurrency = paymentCurrencies[0] ?? requestedCurrency;
  const effectiveAmount = toDecimal(
    payments.length > 0
      ? payments.reduce((sum, line) => sum + line.amount, 0)
      : requestedAmountValue,
  ).toDecimalPlaces(2);
  const scalarFeeAmount = Number(
    hasFee
      ? (body.payment_fee_amount ?? 0)
      : hasPayments
        ? 0
        : (payloadObject.payment_fee_amount ?? 0),
  );
  if (
    !payments.length &&
    hasFee &&
    (!Number.isFinite(scalarFeeAmount) || scalarFeeAmount < 0)
  ) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "El cargo del pago es inválido.",
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_FEE_INVALID",
    });
  }
  const effectivePaymentFeeAmount = toDecimal(
    payments.length
      ? payments.reduce((sum, line) => sum + line.fee_amount, 0)
      : Math.max(0, Number.isFinite(scalarFeeAmount) ? scalarFeeAmount : 0),
  )
    .toDecimalPlaces(2)
    .toNumber();
  const effectiveAllocatableAmountValue = getOperatorPaymentAllocatableAmount(
    effectiveAmount.toNumber(),
    effectivePaymentFeeAmount,
  );

  const allocations = hasAllocations
    ? parseGroupOperatorPaymentAllocations(body.allocations)
    : parseGroupOperatorPaymentAllocations(payloadObject.allocations);
  const serviceRefs = getServiceRefsFromAllocations(allocations);
  if (
    hasAllocations ||
    hasPayments ||
    hasFee ||
    hasExcessAction ||
    hasMissingAction ||
    reconcile ||
    amountChanged ||
    hasOwn(body, "currency") ||
    hasOwn(body, "operator_id")
  ) {
    const allocationsValidation = validateAllocations({
      allocations,
      amountValue: effectiveAllocatableAmountValue,
      paymentCurrency: effectiveCurrency,
    });
    if (!allocationsValidation.ok) {
      throw new GroupFinanceRequestError({
        status: 400,
        message: allocationsValidation.message,
        code: allocationsValidation.code,
      });
    }
    const servicesValidation = await validateServicesConsistency(tx, {
      agencyId: ctx.auth.id_agency,
      groupId: ctx.group.id_travel_group,
      departureId: existing.travel_group_departure_id,
      operatorId: nextOperatorId,
      serviceRefs,
    });
    if (!servicesValidation.ok) {
      throw new GroupFinanceRequestError({
        status: 400,
        message: servicesValidation.message,
        code: servicesValidation.code,
      });
    }
  }

  const rewritesPaymentLines =
    hasPayments ||
    (storedPayments.length > 0 &&
      (amountChanged ||
        hasOwn(body, "currency") ||
        hasOwn(body, "payment_method") ||
        hasOwn(body, "account")));
  if (rewritesPaymentLines && payments.length > 0) {
    data.currency = effectiveCurrency;
    data.amount = effectiveAmount;
    data.payment_method = payments[0].payment_method;
    data.account = payments[0].account ?? null;
  }

  const excessAction = hasExcessAction
    ? normalizeGroupOperatorExcessAction(body.excess_action)
    : undefined;
  if (hasExcessAction && excessAction === undefined) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "excess_action inválido.",
      code: "GROUP_FINANCE_EXCESS_ACTION_INVALID",
    });
  }
  const missingAction = hasMissingAction
    ? normalizeGroupOperatorMissingAction(body.excess_missing_account_action)
    : undefined;
  if (hasMissingAction && missingAction === undefined) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "excess_missing_account_action inválido.",
      code: "GROUP_FINANCE_EXCESS_MISSING_ACTION_INVALID",
    });
  }

  if (
    hasAllocations ||
    rewritesPaymentLines ||
    hasFee ||
    hasExcessAction ||
    hasMissingAction ||
    hasOwn(body, "base_amount") ||
    hasOwn(body, "base_currency") ||
    hasOwn(body, "counter_amount") ||
    hasOwn(body, "counter_currency")
  ) {
    payloadTouched = true;
    payloadObject.source = "groups-finance";
    payloadObject.allocations = allocations;
    payloadObject.payments = payments;
    if (rewritesPaymentLines || hasFee) {
      payloadObject.payment_fee_amount = effectivePaymentFeeAmount;
    }
    if (hasExcessAction) payloadObject.excess_action = excessAction ?? "carry";
    if (hasMissingAction)
      payloadObject.excess_missing_account_action = missingAction ?? "carry";
    payloadObject.base_amount = hasOwn(body, "base_amount")
      ? data.base_amount == null
        ? null
        : toAmountNumber(data.base_amount)
      : existing.base_amount == null
        ? null
        : toAmountNumber(existing.base_amount);
    payloadObject.base_currency = hasOwn(body, "base_currency")
      ? (data.base_currency ?? null)
      : existing.base_currency;
    payloadObject.counter_amount = hasOwn(body, "counter_amount")
      ? data.counter_amount == null
        ? null
        : toAmountNumber(data.counter_amount)
      : existing.counter_amount == null
        ? null
        : toAmountNumber(existing.counter_amount);
    payloadObject.counter_currency = hasOwn(body, "counter_currency")
      ? (data.counter_currency ?? null)
      : existing.counter_currency;
    if (hasAllocations) data.service_refs = serviceRefs;
    touched = true;
  }

  if (reconcile) {
    data.excess_managed = true;
  }
  if (!touched && !reconcile) {
    throw new GroupFinanceRequestError({
      status: 400,
      message: "No hay cambios para guardar.",
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_PATCH_EMPTY",
    });
  }

  if (payloadTouched) {
    data.payload = payloadObject as Prisma.InputJsonValue;
  }
  return tx.travelGroupOperatorPayment.update({
    where: {
      id_travel_group_operator_payment:
        existing.id_travel_group_operator_payment,
    },
    data,
  });
}

async function handleMutation(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireGroupFinanceContext(req, res, {
    write: true,
    operation: "operator_payments",
  });
  if (!ctx) return;

  const paymentId = parseOptionalPositiveInt(
    Array.isArray(req.query.paymentId)
      ? req.query.paymentId[0]
      : req.query.paymentId,
  );
  if (!paymentId) {
    return groupApiError(res, 400, "El identificador del pago es inválido.", {
      code: "GROUP_FINANCE_OPERATOR_PAYMENT_ID_INVALID",
    });
  }

  const deleting = req.method === "DELETE";
  if (
    !deleting &&
    (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
  ) {
    return groupApiError(res, 400, "Body inválido o vacío.", {
      code: "GROUP_FINANCE_BODY_INVALID",
    });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await lockPayment(
        tx,
        ctx.auth.id_agency,
        ctx.group.id_travel_group,
        paymentId,
      );
      if (deleting) {
        await syncGroupOperatorPaymentExcess(tx, {
          auth: ctx.auth,
          payment: existing,
          deleting,
        });
        await tx.travelGroupOperatorPayment.delete({
          where: { id_travel_group_operator_payment: paymentId },
        });
        return null;
      }
      const body = req.body as Record<string, unknown>;
      const payment = await updatePayment(tx, ctx, existing, body);
      const creditedAmount = await syncGroupOperatorPaymentExcess(tx, {
        auth: ctx.auth,
        payment,
        previousPayment: existing,
        reconcile: body.reconcile_excess === true,
      });
      return {
        success: true,
        excess: describeGroupOperatorPaymentExcess(payment, creditedAmount),
      };
    });
    if (deleting) return res.status(204).end();
    return res.status(200).json(result);
  } catch (error) {
    if (isGroupFinanceRequestError(error)) {
      return groupApiError(res, error.status, error.message, {
        code: error.code,
        solution: error.solution,
      });
    }
    console.error(`[groups][finance][operator-payments][${req.method}]`, error);
    return groupApiError(
      res,
      500,
      "No pudimos guardar el cambio en el pago al operador.",
      {
        code: "GROUP_FINANCE_OPERATOR_PAYMENT_MUTATION_ERROR",
        solution: "Reintentá en unos segundos.",
      },
    );
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method === "GET") return handleGet(req, res);
  if (
    req.method === "PUT" ||
    req.method === "PATCH" ||
    req.method === "DELETE"
  ) {
    return handleMutation(req, res);
  }
  res.setHeader("Allow", ["GET", "PUT", "PATCH", "DELETE"]);
  return res.status(405).end(`Method ${req.method} Not Allowed`);
}
