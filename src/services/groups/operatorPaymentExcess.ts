import { Prisma, type TravelGroupOperatorPayment } from "@prisma/client";
import { getFinanceSectionGrants } from "@/lib/accessControl";
import { getNextAgencyCounter } from "@/lib/agencyCounters";
import { normalizeCurrencyCode } from "@/lib/groups/currency";
import type { GroupFinanceContext } from "@/lib/groups/financeShared";
import { GroupFinanceRequestError } from "@/lib/groups/groupFinanceMutationGuards";
import { isOperatorCreditMethodName } from "@/lib/groups/groupReceiptMetadata";
import {
  asPayloadObject,
  GROUP_OPERATOR_PAYMENT_TOLERANCE,
  normalizeGroupOperatorExcessAction,
  normalizeGroupOperatorMissingAction,
  normalizeGroupOperatorPaymentLines,
  parseGroupOperatorPaymentAllocations,
  sumAssignedAmount,
} from "@/lib/groups/operatorPaymentsValidation";
import { ensurePlanFeatureAccess } from "@/lib/planAccess.server";
import { getOperatorPaymentAllocatableAmount } from "@/utils/investments/allocations";
import { canAccessFinanceSection } from "@/utils/permissions";

type ExcessInput = Pick<
  TravelGroupOperatorPayment,
  "payload" | "currency" | "payment_method" | "operator_id" | "excess_managed"
> & { amount: Prisma.Decimal | number | string };

function getExcess(payment: ExcessInput) {
  const payload = asPayloadObject(payment.payload);
  const currency = normalizeCurrencyCode(payment.currency);
  const allocations = parseGroupOperatorPaymentAllocations(payload.allocations);
  const payments = normalizeGroupOperatorPaymentLines(
    payload.payments,
    currency,
  );
  const usesOperatorCredit = payments.length
    ? payments.some((line) => isOperatorCreditMethodName(line.payment_method))
    : isOperatorCreditMethodName(payment.payment_method);
  const allocatable = getOperatorPaymentAllocatableAmount(
    Number(payment.amount),
    Number(payload.payment_fee_amount ?? 0),
  );
  const difference = new Prisma.Decimal(allocatable)
    .minus(sumAssignedAmount(allocations))
    .toDecimalPlaces(2);
  return {
    amount:
      allocations.length &&
      !usesOperatorCredit &&
      difference.gt(GROUP_OPERATOR_PAYMENT_TOLERANCE)
        ? difference
        : new Prisma.Decimal(0),
    currency,
    operatorId: payment.operator_id,
    action:
      normalizeGroupOperatorExcessAction(payload.excess_action) ?? "carry",
    missingAction:
      normalizeGroupOperatorMissingAction(
        payload.excess_missing_account_action,
      ) ?? "carry",
  };
}

export function describeGroupOperatorPaymentExcess(
  payment: ExcessInput,
  creditedAmount: Prisma.Decimal | number | string | null,
) {
  const { amount, currency } = getExcess(payment);
  if (creditedAmount != null) {
    return {
      status: "credited" as const,
      amount: Number(creditedAmount),
      currency,
    };
  }
  if (amount.isZero()) return null;
  return {
    status: payment.excess_managed
      ? ("pending" as const)
      : ("historical" as const),
    amount: amount.toNumber(),
    currency,
  };
}

async function requireExcessAccess(
  tx: Prisma.TransactionClient,
  auth: GroupFinanceContext["auth"],
) {
  const grants = await getFinanceSectionGrants(auth.id_agency, auth.id_user);
  const plan = await ensurePlanFeatureAccess(auth.id_agency, "credits", tx);
  if (!plan.allowed || !canAccessFinanceSection(auth.role, grants, "credits")) {
    throw new GroupFinanceRequestError({
      status: 403,
      code: "GROUP_OPERATOR_PAYMENT_EXCESS_FORBIDDEN",
      message:
        "Necesitás acceso a Cuentas Corrientes para modificar este saldo a favor.",
    });
  }
}

export async function syncGroupOperatorPaymentExcess(
  tx: Prisma.TransactionClient,
  args: {
    auth: GroupFinanceContext["auth"];
    payment: TravelGroupOperatorPayment;
    previousPayment?: TravelGroupOperatorPayment;
    deleting?: boolean;
    reconcile?: boolean;
  },
) {
  const { auth, payment, previousPayment, deleting, reconcile } = args;
  const existing = await tx.creditEntry.findUnique({
    where: {
      id_agency_travel_group_operator_payment_id: {
        id_agency: auth.id_agency,
        travel_group_operator_payment_id:
          payment.id_travel_group_operator_payment,
      },
    },
  });
  if (!payment.excess_managed && !existing) return null;

  const excess = getExcess(payment);
  if (previousPayment?.excess_managed && !deleting && !reconcile) {
    const previous = getExcess(previousPayment);
    if (
      excess.amount.eq(previous.amount) &&
      excess.currency === previous.currency &&
      excess.operatorId === previous.operatorId &&
      excess.action === previous.action &&
      excess.missingAction === previous.missingAction &&
      (!existing ||
        existing.value_date?.getTime() === payment.paid_at?.getTime())
    ) {
      return existing?.amount ?? null;
    }
  }

  let accountId: number | undefined;
  let accessChecked = false;
  const hasExcess = !deleting && excess.amount.gt(0);
  if (
    hasExcess &&
    excess.operatorId == null &&
    (excess.action === "credit_entry" || excess.missingAction !== "carry")
  ) {
    throw new GroupFinanceRequestError({
      status: 400,
      code: "GROUP_OPERATOR_PAYMENT_EXCESS_OPERATOR_REQUIRED",
      message:
        "Seleccioná un operador para registrar el excedente en Cuentas Corrientes.",
    });
  }

  if (hasExcess && excess.operatorId != null) {
    // Serialize account creation for the operator and coordinate with operator deletion.
    const operators = await tx.$queryRaw<Array<{ id_operator: number }>>`
      SELECT "id_operator" FROM "Operator"
      WHERE "id_agency" = ${auth.id_agency} AND "id_operator" = ${excess.operatorId}
      FOR NO KEY UPDATE
    `;
    if (!operators.length) {
      throw new GroupFinanceRequestError({
        status: 400,
        code: "GROUP_OPERATOR_PAYMENT_EXCESS_OPERATOR_INVALID",
        message: "El operador del pago no pertenece a tu agencia.",
      });
    }
    const where = {
      id_agency: auth.id_agency,
      operator_id: excess.operatorId,
      client_id: null,
      currency: excess.currency,
    };
    const previousAccount =
      existing &&
      (await tx.creditAccount.findFirst({
        where: { ...where, id_credit_account: existing.account_id },
        select: { id_credit_account: true, enabled: true },
      }));
    const reusable =
      previousAccount &&
      (previousAccount.enabled || excess.amount.lte(existing.amount));
    const account = reusable
      ? previousAccount
      : await tx.creditAccount.findFirst({
          where: { ...where, enabled: true },
          orderBy: { id_credit_account: "asc" },
          select: { id_credit_account: true },
        });
    accountId = account?.id_credit_account;

    if (
      accountId ||
      existing ||
      excess.action === "credit_entry" ||
      excess.missingAction !== "carry"
    ) {
      await requireExcessAccess(tx, auth);
      accessChecked = true;
    }
    if (
      !accountId &&
      (previousAccount ||
        (excess.missingAction === "create" &&
          (await tx.creditAccount.count({ where }))))
    ) {
      throw new GroupFinanceRequestError({
        status: 409,
        code: "GROUP_OPERATOR_PAYMENT_EXCESS_ACCOUNT_DISABLED",
        message:
          "La cuenta corriente del operador en esta moneda está deshabilitada.",
        solution: "Habilitá la cuenta antes de acreditar un importe nuevo.",
      });
    }
    if (!accountId && excess.missingAction === "block") {
      throw new GroupFinanceRequestError({
        status: 409,
        code: "GROUP_OPERATOR_PAYMENT_EXCESS_ACCOUNT_MISSING",
        message: "No hay cuenta corriente del operador en la moneda del pago.",
        solution: "Elegí crear la cuenta o conservar el excedente pendiente.",
      });
    }
    if (!accountId && excess.missingAction === "create") {
      const accountNumber = await getNextAgencyCounter(
        tx,
        auth.id_agency,
        "credit_account",
      );
      const created = await tx.creditAccount.create({
        data: { ...where, agency_credit_account_id: accountNumber },
        select: { id_credit_account: true },
      });
      accountId = created.id_credit_account;
    }
  }
  if (existing && !accessChecked) {
    await requireExcessAccess(tx, auth);
  }

  if (!accountId && !existing) return null;
  const entryNumber =
    accountId && !existing
      ? await getNextAgencyCounter(tx, auth.id_agency, "credit_entry")
      : null;

  const accountIds = new Set<number>();
  if (existing) accountIds.add(existing.account_id);
  if (accountId) accountIds.add(accountId);
  for (const id of [...accountIds].sort((a, b) => a - b)) {
    // An investment stores a positive amount and contributes a negative balance.
    const oldAmount = existing?.account_id === id ? existing.amount : 0;
    const target = accountId === id;
    const delta = new Prisma.Decimal(oldAmount).minus(
      target ? excess.amount : 0,
    );
    const where = {
      id_credit_account: id,
      id_agency: auth.id_agency,
      ...(target && {
        operator_id: excess.operatorId,
        client_id: null,
        currency: excess.currency,
        ...(delta.lt(0) && { enabled: true }),
      }),
    };
    const count = delta.isZero()
      ? await tx.creditAccount.count({ where })
      : (
          await tx.creditAccount.updateMany({
            where,
            data: { balance: { increment: delta } },
          })
        ).count;
    if (count !== 1) {
      throw new GroupFinanceRequestError({
        status: 409,
        code: "GROUP_OPERATOR_PAYMENT_EXCESS_ACCOUNT_CHANGED",
        message: "La cuenta corriente del operador cambió. Volvé a intentar.",
      });
    }
  }

  if (!accountId) {
    if (existing)
      await tx.creditEntry.delete({ where: { id_entry: existing.id_entry } });
    return null;
  }
  const paymentId = payment.id_travel_group_operator_payment;
  const number = payment.agency_travel_group_operator_payment_id ?? paymentId;
  const carry = excess.action === "carry";
  const data = {
    account_id: accountId,
    amount: excess.amount,
    currency: excess.currency,
    value_date: payment.paid_at,
    concept: `${carry ? "Saldo a favor" : "Excedente"} del pago grupal N° ${number}`,
    reference: `GOP-${paymentId}-${carry ? "CARRY" : "EXCESS"}`,
  };
  if (existing) {
    await tx.creditEntry.update({
      where: { id_entry: existing.id_entry },
      data,
    });
  } else if (entryNumber != null) {
    await tx.creditEntry.create({
      data: {
        ...data,
        id_agency: auth.id_agency,
        agency_credit_entry_id: entryNumber,
        travel_group_operator_payment_id: paymentId,
        created_by: auth.id_user,
        doc_type: "investment",
      },
    });
  }
  return excess.amount;
}
