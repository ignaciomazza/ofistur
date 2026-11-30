import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import type { GroupFinanceContext } from "@/lib/groups/financeShared";
import {
  findGroupCollectionAttempt,
  hashGroupCollectionRequest,
  reversedGroupCollectionReceiptIds,
} from "@/services/groups/collectionAttempts";

const requireCreditAccess = vi.hoisted(() => vi.fn());
vi.mock("@/services/groups/receiptOperatorCredit", () => ({
  requireReceiptOperatorCreditAccess: requireCreditAccess,
}));

const ctx = {
  auth: { id_agency: 2, id_user: 3, role: "gerente" },
  group: { id_travel_group: 7 },
} as GroupFinanceContext;
const key = "collection-attempt-key";
const attempt = {
  id_agency: 2,
  travel_group_id: 7,
  request_key: key,
  request_hash: "first-hash",
  operation: "receipt",
  requires_operator_credit: true,
  receipt_id: null,
  receipt_ids: [17],
  result: { success: true, receipt: { id_receipt: 17 } },
};

function mockTransaction() {
  const findUnique = vi.fn().mockResolvedValue(attempt);
  const findMany = vi.fn().mockResolvedValue([]);
  const tx = {
    $executeRaw: vi.fn(),
    travelGroupReceiptCreditRequest: { findUnique },
    travelGroupReceipt: { findMany },
  } as unknown as Prisma.TransactionClient;
  return { tx, findUnique, findMany };
}

describe("group collection attempts", () => {
  it("accepts the same receipt hash produced by the former credit-only endpoint", () => {
    const legacyPayload = {
      request_key: "legacy-credit-attempt",
      passengerId: 9,
      amount: 25,
      payments: [{ credit_account_id: 4, amount: 25, payment_currency: "USD" }],
    };
    expect(hashGroupCollectionRequest(legacyPayload, "receipt")).toBe(
      "3d7b259eca30b030d01f8d4f18592cf2cbbd8788f593f4466495b8213c0abdeb",
    );
  });

  it("looks up a confirmed receipt without installment data and rechecks credit permissions", async () => {
    const { tx, findUnique } = mockTransaction();
    requireCreditAccess.mockClear();
    await expect(
      findGroupCollectionAttempt(tx, ctx, "receipt", key),
    ).resolves.toEqual(attempt);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id_agency_request_key: { id_agency: 2, request_key: key } },
    });
    expect(requireCreditAccess).toHaveBeenCalledWith(tx, ctx.auth);
  });

  it("does not return the result for a different group, operation or payload", async () => {
    const { tx } = mockTransaction();
    const otherGroup = { ...ctx, group: { ...ctx.group, id_travel_group: 8 } };
    await expect(
      findGroupCollectionAttempt(tx, otherGroup, "receipt", key),
    ).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      findGroupCollectionAttempt(tx, ctx, "bulk", key, "first-hash"),
    ).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      findGroupCollectionAttempt(tx, ctx, "receipt", key, "changed"),
    ).rejects.toMatchObject({
      status: 409,
    });
  });

  it("retains the original receipt ID when the linked receipt is annulled", async () => {
    const { tx, findMany } = mockTransaction();
    await expect(
      reversedGroupCollectionReceiptIds(tx, attempt),
    ).resolves.toEqual([17]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        id_agency: 2,
        travel_group_id: 7,
        id_travel_group_receipt: { in: [17] },
      },
      select: { id_travel_group_receipt: true },
    });
  });
});
