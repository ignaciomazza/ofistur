import { createHash } from "node:crypto";
import type { Prisma, TravelGroupReceiptCreditRequest } from "@prisma/client";
import type { GroupFinanceContext } from "@/lib/groups/financeShared";
import { GroupFinanceRequestError } from "@/lib/groups/groupFinanceMutationGuards";
import { requireReceiptOperatorCreditAccess } from "@/services/groups/receiptOperatorCredit";

type Operation = "receipt" | "bulk";

// A recovery can wait for the original transaction, including a multi-passenger batch.
export const GROUP_COLLECTION_TRANSACTION_OPTIONS = {
  maxWait: 5_000,
  timeout: 20_000,
};

export function isGroupCollectionRequestKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(value);
}

export function hashGroupCollectionRequest(body: object, operation: Operation) {
  // Keep the original receipt hash algorithm for keys issued before this migration.
  const input = { ...body, request_key: undefined };
  if (operation === "bulk") Object.assign(input, { requestKey: undefined });
  return createHash("sha256")
    .update(
      JSON.stringify(input, (_, value: unknown) => {
        if (value === null || typeof value !== "object" || Array.isArray(value))
          return value;
        return Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
        );
      }),
    )
    .digest("hex");
}

export async function findGroupCollectionAttempt(
  tx: Prisma.TransactionClient,
  ctx: GroupFinanceContext,
  operation: Operation,
  requestKey: string,
  requestHash?: string,
) {
  const agencyId = ctx.auth.id_agency;
  // Use the same lock as the original operator-credit receipt endpoint.
  const lockKey = `group-receipt-credit:${agencyId}:${requestKey}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(77447::integer, hashtext(${lockKey}))`;
  const attempt = await tx.travelGroupReceiptCreditRequest.findUnique({
    where: {
      id_agency_request_key: { id_agency: agencyId, request_key: requestKey },
    },
  });
  const matchesScope =
    attempt &&
    attempt.travel_group_id === ctx.group.id_travel_group &&
    attempt.operation === operation;
  if (requestHash === undefined && !matchesScope) {
    throw new GroupFinanceRequestError({
      status: 404,
      code: "GROUP_COLLECTION_REQUEST_NOT_FOUND",
      message: "No encontramos un cobro confirmado con ese identificador.",
    });
  }
  if (!attempt) return null;
  if (
    !matchesScope ||
    (requestHash !== undefined && attempt.request_hash !== requestHash)
  ) {
    throw new GroupFinanceRequestError({
      status: 409,
      code:
        operation === "receipt"
          ? "GROUP_RECEIPT_REQUEST_KEY_REUSED"
          : "GROUP_COLLECT_REQUEST_KEY_REUSED",
      message: "Esa clave ya identifica otra operación de cobro.",
    });
  }
  if (attempt.requires_operator_credit) {
    await requireReceiptOperatorCreditAccess(tx, ctx.auth);
  }
  return attempt;
}

export async function saveGroupCollectionAttempt(
  tx: Prisma.TransactionClient,
  ctx: GroupFinanceContext,
  input: {
    operation: Operation;
    requestKey: string;
    requestHash: string;
    requiresOperatorCredit: boolean;
    receiptIds: number[];
    result: Prisma.InputJsonObject;
  },
) {
  await tx.travelGroupReceiptCreditRequest.create({
    data: {
      id_agency: ctx.auth.id_agency,
      travel_group_id: ctx.group.id_travel_group,
      request_key: input.requestKey,
      request_hash: input.requestHash,
      operation: input.operation,
      requires_operator_credit: input.requiresOperatorCredit,
      receipt_id: input.operation === "receipt" ? input.receiptIds[0] : null,
      receipt_ids: input.receiptIds,
      result: input.result,
    },
  });
}

export async function reversedGroupCollectionReceiptIds(
  tx: Prisma.TransactionClient,
  attempt: TravelGroupReceiptCreditRequest,
): Promise<number[]> {
  if (!attempt.receipt_ids.length) return [];
  const receipts = await tx.travelGroupReceipt.findMany({
    where: {
      id_agency: attempt.id_agency,
      travel_group_id: attempt.travel_group_id,
      id_travel_group_receipt: { in: attempt.receipt_ids },
    },
    select: { id_travel_group_receipt: true },
  });
  const activeIds = new Set(
    receipts.map((receipt) => receipt.id_travel_group_receipt),
  );
  return attempt.receipt_ids.filter((id) => !activeIds.has(id));
}
