import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  executeRaw: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    $queryRaw: db.queryRaw,
    $executeRaw: db.executeRaw,
    $transaction: (run: (tx: { $queryRaw: typeof db.queryRaw }) => unknown) =>
      run({ $queryRaw: db.queryRaw }),
  },
}));

vi.mock("@/lib/agencyCounters", () => ({
  getNextAgencyCounter: vi.fn().mockResolvedValue(15),
}));

vi.mock("@/lib/groups/financeShared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/groups/financeShared")>()),
  requireGroupFinanceContext: vi.fn().mockResolvedValue({
    auth: { id_agency: 1 },
    group: { id_travel_group: 3 },
  }),
}));

import createDue from "@/pages/api/groups/[id]/finance/operator-dues";
import updateDue from "@/pages/api/groups/[id]/finance/operator-dues/[dueId]";

function request(method: "POST" | "PUT", body: Record<string, unknown>) {
  return {
    method,
    body,
    query: { id: "3", dueId: "6" },
  } as unknown as NextApiRequest;
}

function response() {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return { res, http: res as unknown as NextApiResponse };
}

describe("group operator due status writes", () => {
  beforeEach(() => {
    db.queryRaw.mockReset();
    db.executeRaw.mockReset();
  });

  it("creates a PAGADO due using the canonical PAGADA status", async () => {
    const day = new Date("2026-11-26T03:00:00.000Z");
    db.queryRaw.mockResolvedValueOnce([{ due_date: day, created_at: day }]);
    const { res, http } = response();

    await createDue(
      request("POST", {
        status: "PAGADO",
        dueDate: "2026-11-26",
        concept: "Seña",
        amount: 80,
        currency: "USD",
      }),
      http,
    );

    expect(res.status).toHaveBeenCalledWith(201);
    expect(db.queryRaw).toHaveBeenCalledWith(
      expect.objectContaining({ values: expect.arrayContaining(["PAGADA"]) }),
    );
  });

  it("updates a due using the equivalent status alias", async () => {
    db.queryRaw.mockResolvedValueOnce([{ id_travel_group_operator_due: 6 }]);
    const { res, http } = response();

    await updateDue(request("PUT", { status: " pagado " }), http);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(db.executeRaw).toHaveBeenCalledWith(
      expect.objectContaining({ values: ["PAGADA", 6, 1, 3] }),
    );
  });

  it.each(["PARCIAL", "DESCONOCIDO", 123])(
    "rejects unsupported update status %s",
    async (status) => {
      db.queryRaw.mockResolvedValueOnce([{ id_travel_group_operator_due: 6 }]);
      const { res, http } = response();

      await updateDue(request("PUT", { status }), http);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: "GROUP_FINANCE_DUE_STATUS_INVALID" }),
      );
      expect(db.executeRaw).not.toHaveBeenCalled();
    },
  );
});
