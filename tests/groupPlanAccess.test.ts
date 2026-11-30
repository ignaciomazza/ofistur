import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveAuth: vi.fn(),
  prisma: {
    user: { findUnique: vi.fn() },
    agency: { findUnique: vi.fn() },
    agencyBillingConfig: { findUnique: vi.fn() },
    travelGroup: { findMany: vi.fn() },
    travelGroupConfig: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}));

vi.mock("@/lib/auth", () => ({ resolveAuth: mocks.resolveAuth }));
vi.mock("@/lib/prisma", () => ({ default: mocks.prisma }));

import groupsHandler from "@/pages/api/groups";
import configHandler from "@/pages/api/groups/config";

function createResponse() {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return { res, response: res as unknown as NextApiResponse };
}

function authenticateAs(role: string) {
  mocks.resolveAuth.mockResolvedValue({ id_user: 1, id_agency: 10, role });
  mocks.prisma.user.findUnique.mockResolvedValue({ id_agency: 10, role });
}

describe("group API access by plan and role", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authenticateAs("gerente");
    mocks.prisma.agency.findUnique.mockResolvedValue({
      id_agency: 10,
      billing_owner_agency_id: null,
    });
    mocks.prisma.travelGroup.findMany.mockResolvedValue([]);
    mocks.prisma.travelGroupConfig.findUnique.mockResolvedValue(null);
    mocks.prisma.travelGroupConfig.upsert.mockResolvedValue({
      id_agency: 10,
      default_waitlist_enabled: true,
    });
  });

  describe.each(["basico", "medio", "pro"] as const)("%s plan", (plan) => {
    beforeEach(() => {
      mocks.prisma.agencyBillingConfig.findUnique.mockResolvedValue({ plan_key: plan });
    });

    it("allows listing groups within the authenticated agency", async () => {
      const { res, response } = createResponse();

      await groupsHandler({ method: "GET", query: {} } as NextApiRequest, response);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ items: [], next_cursor: null });
      expect(mocks.prisma.travelGroup.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id_agency: 10 } }),
      );
    });

    it.each(["desarrollador", "gerente", "administrativo", "lider"])(
      "allows %s to update group configuration",
      async (role) => {
        authenticateAs(role);
        const { res, response } = createResponse();

        await configHandler(
          { method: "PATCH", body: { default_waitlist_enabled: true } } as NextApiRequest,
          response,
        );

        expect(res.status).toHaveBeenCalledWith(200);
        expect(mocks.prisma.travelGroupConfig.upsert).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id_agency: 10 },
            update: { default_waitlist_enabled: true },
          }),
        );
      },
    );

    it.each(["vendedor", "marketing"])(
      "still prevents %s from updating group configuration",
      async (role) => {
        authenticateAs(role);
        const { res, response } = createResponse();

        await configHandler(
          { method: "PATCH", body: { default_waitlist_enabled: true } } as NextApiRequest,
          response,
        );

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({ code: "GROUP_CONFIG_UPDATE_FORBIDDEN" }),
        );
        expect(mocks.prisma.travelGroupConfig.upsert).not.toHaveBeenCalled();
      },
    );

    it("still prevents marketing from creating groups", async () => {
      authenticateAs("marketing");
      const { res, response } = createResponse();

      await groupsHandler(
        { method: "POST", body: { name: "Grupal", type: "AGENCIA" } } as NextApiRequest,
        response,
      );

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: "GROUP_CREATE_FORBIDDEN" }),
      );
    });
  });

  it("still rejects unauthenticated requests", async () => {
    mocks.resolveAuth.mockResolvedValue(null);
    const { res, response } = createResponse();

    await groupsHandler({ method: "GET", query: {} } as NextApiRequest, response);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(mocks.prisma.travelGroup.findMany).not.toHaveBeenCalled();
  });
});
