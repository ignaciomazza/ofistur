import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { deleteClientIfUnused } from "@/lib/clientDeletion";

const models = [
  "invoiceIssuanceAttempt",
  "travelGroupPassenger",
  "travelGroupClientPayment",
  "travelGroupReceipt",
  "travelGroupInvoice",
] as const;
const tx = {
  $queryRaw: vi.fn(),
  client: { findFirst: vi.fn(), delete: vi.fn() },
  invoiceIssuanceAttempt: { count: vi.fn() },
  travelGroupPassenger: { count: vi.fn() },
  travelGroupClientPayment: { count: vi.fn() },
  travelGroupReceipt: { count: vi.fn() },
  travelGroupInvoice: { count: vi.fn() },
};
const db = tx as unknown as Prisma.TransactionClient;

describe("client deletion keeps group identities and financial references", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    tx.$queryRaw.mockResolvedValue([{ id_client: 12 }]);
    tx.client.findFirst.mockResolvedValue({
      bookings: [],
      titular_bookings: [],
      invoices: [],
    });
    for (const model of models) tx[model].count.mockResolvedValue(0);
  });

  it.each(models)(
    "blocks deletion when %s still references the client",
    async (model) => {
      tx[model].count.mockResolvedValue(1);
      expect(await deleteClientIfUnused(db, 5, 12)).toBe("has_movements");
      expect(tx.client.delete).not.toHaveBeenCalled();
    },
  );

  it("also checks secondary clients listed on a group receipt", async () => {
    await deleteClientIfUnused(db, 5, 12);
    expect(tx.travelGroupReceipt.count).toHaveBeenCalledWith({
      where: {
        id_agency: 5,
        OR: [{ client_id: 12 }, { client_ids: { has: 12 } }],
      },
    });
  });

  it.each(["bookings", "titular_bookings", "invoices"])(
    "preserves the existing guard for %s",
    async (relation) => {
      tx.client.findFirst.mockResolvedValue({
        bookings: [],
        titular_bookings: [],
        invoices: [],
        [relation]: [{}],
      });
      expect(await deleteClientIfUnused(db, 5, 12)).toBe("has_movements");
      expect(tx.client.delete).not.toHaveBeenCalled();
    },
  );

  it("only deletes an unused client after locking and checking its agency", async () => {
    expect(await deleteClientIfUnused(db, 5, 12)).toBe("deleted");
    expect(tx.client.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id_client: 12, id_agency: 5 } }),
    );
    expect(tx.client.delete).toHaveBeenCalledTimes(1);
    expect(tx.client.delete).toHaveBeenCalledWith({ where: { id_client: 12 } });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.client.delete.mock.invocationCallOrder[0],
    );
  });

  it("does not delete a missing client or a client in another agency", async () => {
    tx.$queryRaw.mockResolvedValue([]);
    expect(await deleteClientIfUnused(db, 5, 12)).toBe("not_found");
    expect(tx.client.delete).not.toHaveBeenCalled();
  });

  it("does not delete when a reference check fails", async () => {
    tx.travelGroupInvoice.count.mockRejectedValue(new Error("unavailable"));
    await expect(deleteClientIfUnused(db, 5, 12)).rejects.toThrow(
      "unavailable",
    );
    expect(tx.client.delete).not.toHaveBeenCalled();
  });
});
