import {
  isClientCreditMethodName,
  VIRTUAL_CLIENT_CREDIT_METHOD_ID,
} from "@/utils/receipts/creditMethods";
import { Prisma } from "@prisma/client";
import { getFinanceSectionGrants } from "@/lib/accessControl";
import { getNextAgencyCounter } from "@/lib/agencyCounters";
import { GroupFinanceRequestError } from "@/lib/groups/groupFinanceMutationGuards";
import type { GroupFinanceContext } from "@/lib/groups/financeShared";
import {
  isOperatorCreditMethodName,
  OPERATOR_CREDIT_METHOD,
  VIRTUAL_OPERATOR_CREDIT_METHOD_ID,
  type GroupReceiptStoredPaymentLine,
} from "@/lib/groups/groupReceiptMetadata";
import { ensurePlanFeatureAccess } from "@/lib/planAccess.server";
import { canAccessFinanceSection } from "@/utils/permissions";

export async function requireReceiptOperatorCreditAccess(
  tx: Prisma.TransactionClient,
  auth: GroupFinanceContext["auth"],
) {
  const [access, grants] = await Promise.all([
    ensurePlanFeatureAccess(auth.id_agency, "credits", tx),
    getFinanceSectionGrants(auth.id_agency, auth.id_user),
  ]);
  if (
    !access.allowed ||
    !canAccessFinanceSection(auth.role, grants, "credits")
  ) {
    throw new GroupFinanceRequestError({
      status: 403,
      code: "GROUP_RECEIPT_OPERATOR_CREDIT_FORBIDDEN",
      message:
        "Necesitás acceso a Cuentas Corrientes para operar con crédito de operador.",
    });
  }
}

type CreditPosting = {
  operatorId: number;
  currency: string;
  amount: Prisma.Decimal;
};

function invalidCredit(message: string): never {
  throw new GroupFinanceRequestError({
    status: 400,
    code: "GROUP_RECEIPT_OPERATOR_CREDIT_INVALID",
    message,
  });
}

// Un medio de pago de pasajero sin una cuenta para debitar no puede saldar cuotas.
export function rejectUnpostedClientCredit(): never {
  throw new GroupFinanceRequestError({
    status: 400,
    code: "GROUP_RECEIPT_CLIENT_CREDIT_UNSUPPORTED",
    message:
      "Grupales no puede descontar saldo de la cuenta del pasajero. Elegí el medio de cobro real.",
  });
}

export async function resolveReceiptOperatorCredit(
  tx: Prisma.TransactionClient,
  args: {
    agencyId: number;
    payments: GroupReceiptStoredPaymentLine[];
    paymentMethod: string | null;
    previousPayments?: GroupReceiptStoredPaymentLine[];
    preservePaymentDetails?: boolean;
    historical?: {
      payments: GroupReceiptStoredPaymentLine[];
      paymentMethod: string | null;
      financialsChanged: boolean;
    };
  },
) {
  const methods = await tx.financePaymentMethod.findMany({
    where: { id_agency: args.agencyId },
    select: { id_method: true, name: true },
  });
  const methodIds = new Set([
    VIRTUAL_OPERATOR_CREDIT_METHOD_ID,
    ...methods
      .filter((m) => isOperatorCreditMethodName(m.name))
      .map((m) => m.id_method),
  ]);
  const clientMethodIds = new Set([
    VIRTUAL_CLIENT_CREDIT_METHOD_ID,
    ...methods
      .filter((m) => isClientCreditMethodName(m.name))
      .map((m) => m.id_method),
  ]);
  if (
    !args.preservePaymentDetails &&
    (isClientCreditMethodName(args.paymentMethod ?? "") ||
      args.payments.some(
        (p) =>
          clientMethodIds.has(p.payment_method_id ?? 0) ||
          isClientCreditMethodName(p.payment_method ?? ""),
      ))
  )
    rejectUnpostedClientCredit();
  const previousCreditMethodIds = new Set(
    args.previousPayments
      ?.filter((p) => isOperatorCreditMethodName(p.payment_method))
      .map((p) => p.payment_method_id),
  );
  const isCredit = (p: GroupReceiptStoredPaymentLine) =>
    methodIds.has(p.payment_method_id ?? 0) ||
    (p.credit_account_id != null &&
      previousCreditMethodIds.has(p.payment_method_id)) ||
    isOperatorCreditMethodName(p.payment_method);
  const hasCreditReferences = (p: GroupReceiptStoredPaymentLine) =>
    p.operator_id != null || p.credit_account_id != null;
  const creditLines = args.payments.filter(
    (p) => isCredit(p) || hasCreditReferences(p),
  );
  const postings = new Map<number, CreditPosting>();

  if (args.historical) {
    const previousLines = args.historical.payments.filter(
      (p) => isCredit(p) || hasCreditReferences(p),
    );
    const previousHeader = isOperatorCreditMethodName(
      args.historical.paymentMethod,
    );
    const nextHeader = isOperatorCreditMethodName(args.paymentMethod);
    if (
      JSON.stringify(creditLines) !== JSON.stringify(previousLines) ||
      (previousHeader !== nextHeader && previousLines.length === 0) ||
      (previousHeader &&
        previousLines.length === 0 &&
        args.historical.financialsChanged)
    ) {
      throw new GroupFinanceRequestError({
        status: 409,
        code: "GROUP_RECEIPT_HISTORICAL_OPERATOR_CREDIT",
        message:
          "Se conserva el crédito de operador histórico del recibo sin modificar sus imputaciones.",
      });
    }
    return { payments: args.payments, postings };
  }

  if (
    creditLines.length === 0 &&
    isOperatorCreditMethodName(args.paymentMethod)
  ) {
    invalidCredit("Cargá una línea de crédito con operador y cuenta.");
  }
  const payments = args.payments.map((line) => {
    if (!isCredit(line) && !hasCreditReferences(line)) return line;
    if (
      !isCredit(line) ||
      !line.operator_id ||
      !line.credit_account_id ||
      (line.payment_method_id != null &&
        !methodIds.has(line.payment_method_id) &&
        !previousCreditMethodIds.has(line.payment_method_id)) ||
      line.account_id != null ||
      line.account != null
    ) {
      invalidCredit(
        "Cada línea de crédito debe indicar un operador y una cuenta corriente de operador.",
      );
    }
    const amount = new Prisma.Decimal(line.amount).toDecimalPlaces(2);
    if (amount.lte(0))
      invalidCredit("El importe del crédito debe ser mayor a cero.");
    const previous = postings.get(line.credit_account_id);
    if (
      previous &&
      (previous.currency !== line.payment_currency ||
        previous.operatorId !== line.operator_id)
    ) {
      invalidCredit(
        "Una cuenta de crédito sólo admite su operador y su moneda.",
      );
    }
    postings.set(line.credit_account_id, {
      operatorId: line.operator_id,
      currency: line.payment_currency,
      amount: previous ? previous.amount.add(amount) : amount,
    });
    return {
      ...line,
      amount: amount.toNumber(),
      payment_method_id:
        line.payment_method_id != null && methodIds.has(line.payment_method_id)
          ? line.payment_method_id
          : VIRTUAL_OPERATOR_CREDIT_METHOD_ID,
      payment_method: OPERATOR_CREDIT_METHOD,
    };
  });
  return { payments, postings };
}

/** A receipt adds credit by payment currency. Move only the delta of its linked entries. */
export async function syncReceiptOperatorCredit(
  tx: Prisma.TransactionClient,
  args: {
    auth: GroupFinanceContext["auth"];
    receiptId: number;
    receipt?: {
      number: number | null;
      concept: string;
      issueDate: Date;
      postings: Map<number, CreditPosting>;
    };
  },
) {
  const agencyId = args.auth.id_agency;
  const { receipt } = args;
  const postings = receipt?.postings ?? new Map<number, CreditPosting>();
  const existing = await tx.creditEntry.findMany({
    where: { id_agency: agencyId, travel_group_receipt_id: args.receiptId },
  });
  if (!existing.length && !postings.size) return;
  await requireReceiptOperatorCreditAccess(tx, args.auth);

  const previousByAccount = new Map(
    existing.map((entry) => [entry.account_id, entry]),
  );
  const operatorIds = [
    ...new Set(Array.from(postings.values(), (posting) => posting.operatorId)),
  ];
  if (operatorIds.length) {
    const operators = await tx.$queryRaw<Array<{ id_operator: number }>>`
      SELECT "id_operator" FROM "Operator"
      WHERE "id_agency" = ${agencyId} AND "id_operator" IN (${Prisma.join(operatorIds)})
      ORDER BY "id_operator" FOR KEY SHARE
    `;
    if (operators.length !== operatorIds.length)
      invalidCredit("El operador no pertenece a tu agencia.");
  }
  const accountIds = [
    ...new Set([...previousByAccount.keys(), ...postings.keys()]),
  ].sort((a, b) => a - b);
  const entryNumbers = new Map<number, number>();
  for (const accountId of accountIds) {
    if (!previousByAccount.has(accountId)) {
      entryNumbers.set(
        accountId,
        await getNextAgencyCounter(tx, agencyId, "credit_entry"),
      );
    }
  }

  for (const accountId of accountIds) {
    const previous = previousByAccount.get(accountId);
    const posting = postings.get(accountId);
    const delta = (posting?.amount ?? new Prisma.Decimal(0)).minus(
      previous?.amount ?? 0,
    );
    const where = {
      id_credit_account: accountId,
      id_agency: agencyId,
      ...(posting && {
        client_id: null,
        operator_id: posting.operatorId,
        operator: { id_agency: agencyId },
        currency: posting.currency,
        ...(delta.gt(0) && { enabled: true }),
      }),
    };
    const match = delta.isZero()
      ? await tx.creditAccount.count({ where })
      : (
          await tx.creditAccount.updateMany({
            where,
            data: { balance: { increment: delta } },
          })
        ).count;
    if (match !== 1) {
      invalidCredit(
        "La cuenta de crédito debe pertenecer al operador y a la agencia, tener la misma moneda y estar habilitada para nuevos importes.",
      );
    }

    if (previous && !posting) {
      await tx.creditEntry.delete({ where: { id_entry: previous.id_entry } });
      continue;
    }
    if (!posting || !receipt) continue;
    const data = {
      amount: posting.amount,
      concept: receipt.concept,
      value_date: receipt.issueDate,
      currency: posting.currency,
    };
    if (previous) {
      if (
        !delta.isZero() ||
        previous.concept !== data.concept ||
        previous.value_date?.getTime() !== data.value_date?.getTime()
      ) {
        await tx.creditEntry.update({
          where: { id_entry: previous.id_entry },
          data,
        });
      }
    } else {
      await tx.creditEntry.create({
        data: {
          ...data,
          id_agency: agencyId,
          agency_credit_entry_id: entryNumbers.get(accountId)!,
          account_id: accountId,
          travel_group_receipt_id: args.receiptId,
          created_by: args.auth.id_user,
          doc_type: "receipt",
          reference: `GR-${String(receipt.number ?? args.receiptId).padStart(6, "0")}`,
        },
      });
    }
  }
}
