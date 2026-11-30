import type { NextApiRequest, NextApiResponse } from "next";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "role-security-tests-only";
  return {
    previousSecret,
    jwtVerify: vi.fn(),
    prisma: {
      user: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      $transaction: vi.fn(),
    },
  };
});

vi.mock("@/lib/prisma", () => ({ default: mocks.prisma }));
vi.mock("jose", () => ({ jwtVerify: mocks.jwtVerify }));
vi.mock("bcrypt", () => ({ default: { hash: vi.fn(async () => "hash") } }));
vi.mock("@/lib/agencyCounters", () => ({
  getNextAgencyCounter: vi.fn(async () => 1),
}));
vi.mock("@/services/users/userDataMigration", () => ({
  buildUserDataMigrationPreview: vi.fn(),
}));

import users from "@/pages/api/users";
import userById from "@/pages/api/users/[id]";
import session from "@/pages/api/auth/session";
import { resolveAuth } from "@/lib/auth";

const manager = {
  id_user: 1,
  id_agency: 10,
  role: "gerente",
  email: "manager@example.invalid",
};
const userBody = {
  email: "new@example.invalid",
  first_name: "Nombre",
  last_name: "Apellido",
  password: "ParaPruebas1!",
};
function req(method: string, body: Record<string, unknown> = {}) {
  return {
    method,
    body,
    query: { id: "1" },
    headers: { authorization: "Bearer test-token" },
    cookies: {},
  } as unknown as NextApiRequest;
}
function response() {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
  };
  return { res, http: res as unknown as NextApiResponse };
}

describe("agency managers cannot acquire platform developer access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.jwtVerify.mockResolvedValue({ payload: manager });
    mocks.prisma.user.findFirst.mockImplementation(
      async ({ where }: { where: { id_user?: unknown } }) =>
        where.id_user === 1 ? manager : null,
    );
    mocks.prisma.user.findUnique.mockResolvedValue(manager);
    mocks.prisma.$transaction.mockImplementation(
      async (fn: (db: typeof mocks.prisma) => Promise<unknown>) =>
        fn(mocks.prisma),
    );
    mocks.prisma.user.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id_user: 2,
        ...data,
      }),
    );
  });
  afterAll(() => {
    if (mocks.previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = mocks.previousSecret;
  });

  it.each(["desarrollador", "developer", "dev", " DESARROLLADOR "])(
    "rejects creating a user with platform role %s",
    async (role) => {
      const { res, http } = response();
      await users(req("POST", { ...userBody, role }), http);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(mocks.prisma.user.create).not.toHaveBeenCalled();
    },
  );

  it.each(["desarrollador", "developer", "dev", " Desarrollador interno "])(
    "rejects promoting the manager to %s",
    async (role) => {
      const { res, http } = response();
      await userById(
        req("PUT", { ...userBody, password: undefined, role }),
        http,
      );
      expect(res.status).toHaveBeenCalledWith(403);
      expect(mocks.prisma.user.update).not.toHaveBeenCalled();
    },
  );

  it.each(["PUT", "PATCH", "DELETE"])(
    "rejects %s against an existing developer account",
    async (method) => {
      mocks.prisma.user.findUnique.mockResolvedValue({
        ...manager,
        id_user: 2,
        role: "desarrollador",
      });
      const { res, http } = response();
      await userById(req(method, userBody), http);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(mocks.prisma.user.update).not.toHaveBeenCalled();
      expect(mocks.prisma.user.delete).not.toHaveBeenCalled();
    },
  );

  it("still allows managers to create ordinary agency users", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue(null);
    const { res, http } = response();
    await users(req("POST", { ...userBody, role: "vendedor" }), http);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(mocks.prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ role: "vendedor", id_agency: 10 }),
      }),
    );
  });

  it("keeps developer-only role assignment available to actual developers", async () => {
    mocks.prisma.user.findFirst.mockResolvedValue({
      ...manager,
      role: "desarrollador",
    });
    mocks.prisma.user.findUnique.mockResolvedValue(null);
    const { res, http } = response();
    await users(req("POST", { ...userBody, role: "desarrollador" }), http);
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("uses the current database role instead of stale token privileges", async () => {
    mocks.jwtVerify.mockResolvedValue({
      payload: { ...manager, role: "desarrollador" },
    });
    expect(await resolveAuth(req("GET"))).toMatchObject({ role: "gerente" });
    mocks.prisma.user.findFirst.mockResolvedValue({
      ...manager,
      role: "vendedor",
    });
    const { res, http } = response();
    await users(req("POST", { ...userBody, role: "gerente" }), http);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("rejects unknown roles rather than storing arbitrary access labels", async () => {
    const { res, http } = response();
    await userById(
      req("PUT", { ...userBody, password: undefined, role: "superadmin" }),
      http,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mocks.prisma.user.update).not.toHaveBeenCalled();
  });

  it("invalidates sessions after the user is deleted despite a signed token", async () => {
    mocks.prisma.user.findFirst.mockResolvedValue(null);
    expect(await resolveAuth(req("GET"))).toBeNull();
    const { res, http } = response();
    await session(req("GET"), http);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("test-token");
  });
});
