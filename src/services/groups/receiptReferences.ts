import type { Prisma } from "@prisma/client";
import { VIRTUAL_OPERATOR_CREDIT_METHOD_ID, type GroupReceiptStoredPaymentLine } from "@/lib/groups/groupReceiptMetadata";
import { GroupFinanceRequestError } from "@/lib/groups/groupFinanceMutationGuards";

// Receipt identifiers come from the browser. Validate their agency inside the
// same transaction before they can affect client debt, accounts or verification.
export async function validateGroupReceiptReferences(
  tx: Prisma.TransactionClient,
  args: {
    agencyId: number;
    clientIds: number[];
    payments: GroupReceiptStoredPaymentLine[];
  },
) {
  const clients = [...new Set(args.clientIds)];
  const methods = [
    ...new Set(
      args.payments.flatMap((line) =>
        line.payment_method_id && line.payment_method_id !== VIRTUAL_OPERATOR_CREDIT_METHOD_ID
          ? [line.payment_method_id] : [],
      ),
    ),
  ];
  const accounts = [
    ...new Set(
      args.payments.flatMap((line) =>
        line.account_id ? [line.account_id] : [],
      ),
    ),
  ];
  const [clientCount, methodCount, accountCount] = await Promise.all([
    tx.client.count({
      where: { id_agency: args.agencyId, id_client: { in: clients } },
    }),
    methods.length
      ? tx.financePaymentMethod.count({
          where: { id_agency: args.agencyId, id_method: { in: methods } },
        })
      : 0,
    accounts.length
      ? tx.financeAccount.count({
          where: { id_agency: args.agencyId, id_account: { in: accounts } },
        })
      : 0,
  ]);
  if (
    clientCount !== clients.length ||
    methodCount !== methods.length ||
    accountCount !== accounts.length
  )
    throw new GroupFinanceRequestError({
      status: 400,
      code: "GROUP_FINANCE_RECEIPT_REFERENCE_INVALID",
      message:
        "Algún pasajero, método de pago o cuenta del recibo no pertenece a tu agencia.",
    });
}
