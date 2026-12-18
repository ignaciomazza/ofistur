import bcrypt from "bcrypt";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const previousJwtSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "signup-login-test-secret-only";
  return {
    previousJwtSecret,
    tx: {
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn(),
      agency: { create: vi.fn() },
      user: { findFirst: vi.fn(), create: vi.fn() },
      agencyBillingConfig: { create: vi.fn() },
      lead: { create: vi.fn() },
    },
    db: {
      $transaction: vi.fn(),
      user: { findUnique: vi.fn(), update: vi.fn() },
    },
    counter: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ default: mocks.db }));
vi.mock("@/lib/agencyCounters", () => ({
  getNextAgencyCounter: mocks.counter,
}));

import {
  AgencySignupConflict,
  createAgencySignup,
} from "@/services/users/agencySignup";
import { agencySignupSchema } from "@/utils/signupValidation";
import login from "@/pages/api/login";
import { jwtVerify } from "jose";
import type { NextApiRequest, NextApiResponse } from "next";

const input = agencySignupSchema.parse({
  name: "Ana María Pérez",
  agency: "Agencia de ejemplo",
  legal_name: "Agencia de ejemplo SA",
  tax_id: "30-12345678-1",
  email: "Ana@Example.COM",
  password: "Elegida2026!",
  plan_key: "medio",
});

type RecordData = Record<string, unknown>;
let staged: RecordData[] = [];
let committed: RecordData[] = [];

describe("agency registration transaction", () => {
  afterAll(() => {
    if (mocks.previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = mocks.previousJwtSecret;
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
    staged = [];
    committed = [];
    mocks.tx.user.findFirst.mockResolvedValue(null);
    mocks.tx.$queryRaw.mockResolvedValue([]);
    mocks.tx.$executeRaw.mockResolvedValue(1);
    mocks.counter.mockResolvedValue(1);
    mocks.tx.agency.create.mockImplementation(
      async ({ data }: { data: RecordData }) => {
        staged.push(data);
        return { id_agency: 42 };
      },
    );
    for (const model of [
      mocks.tx.user,
      mocks.tx.agencyBillingConfig,
      mocks.tx.lead,
    ]) {
      model.create.mockImplementation(
        async ({ data }: { data: RecordData }) => {
          staged.push(data);
          return data;
        },
      );
    }
    mocks.db.$transaction.mockImplementation(
      async (callback: (tx: typeof mocks.tx) => Promise<unknown>) => {
        const result = await callback(mocks.tx);
        committed = [...staged];
        return result;
      },
    );
  });

  it.each(["basico", "medio", "pro"] as const)(
    "creates an agency, manager, lead and real %s plan together",
    async (plan_key) => {
      const result = await createAgencySignup(
        { ...input, plan_key },
        "landing",
      );
      expect(committed).toHaveLength(4);
      expect(mocks.db.$transaction).toHaveBeenCalledTimes(1);
      expect(mocks.tx.agency.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tax_id: "30123456781",
            legal_name: input.legal_name,
          }),
        }),
      );
      const user = mocks.tx.user.create.mock.calls[0][0].data;
      expect(user).toMatchObject({
        role: "gerente",
        id_agency: 42,
        email: "ana@example.com",
        first_name: "Ana",
        last_name: "María Pérez",
      });
      expect(user.password).not.toBe(input.password);
      expect(await bcrypt.compare(input.password, user.password)).toBe(true);
      expect(mocks.tx.agencyBillingConfig.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          id_agency: 42,
          plan_key,
          billing_users: 3,
        }),
      });
      expect(mocks.tx.lead.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          id_agency: 42,
          source: "landing-signup",
        }),
      });
      expect(result).toEqual({ email: "ana@example.com", plan_key });
      expect(JSON.stringify(result)).not.toContain(input.password);
    },
  );

  it("allows the newly created manager to use the existing login", async () => {
    await createAgencySignup(input, "landing");
    const savedUser = mocks.tx.user.create.mock.calls[0][0].data;
    mocks.db.user.findUnique.mockResolvedValue({ ...savedUser, id_user: 7 });
    mocks.db.user.update.mockResolvedValue({});
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      setHeader: vi.fn(),
    };
    await login(
      {
        method: "POST",
        body: { email: " ANA@EXAMPLE.COM ", password: input.password },
      } as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    expect(res.status).toHaveBeenCalledWith(200);
    const token = res.json.mock.calls[0][0].token;
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(process.env.JWT_SECRET),
    );
    expect(payload).toMatchObject({
      id_user: 7,
      id_agency: 42,
      role: "gerente",
    });
    expect(res.setHeader).toHaveBeenCalledWith(
      "Set-Cookie",
      expect.stringContaining("HttpOnly"),
    );
  });

  it.each([
    [200, "PruebaÑ2026!"],
    [401, "PruebaN2026!"],
  ] as const)(
    "returns %i for a pre-upgrade account",
    async (status, password) => {
      // Synthetic bcrypt 5.1.1 hash. Do not regenerate it with the current library.
      mocks.db.user.findUnique.mockResolvedValue({
        id_user: 7,
        id_agency: 42,
        role: "gerente",
        email: input.email,
        password:
          "$2b$05$trMRLpstJr9hVYHrCem4C.JKHbF4VS1fDrbbqPZLt0IXzoAU3h.EG",
      });
      mocks.db.user.update.mockResolvedValue({});
      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
        setHeader: vi.fn(),
      };
      await login(
        {
          method: "POST",
          body: { email: input.email, password },
        } as NextApiRequest,
        res as unknown as NextApiResponse,
      );
      expect(res.status).toHaveBeenCalledWith(status);
      expect(res.setHeader).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
      expect(mocks.db.user.update).toHaveBeenCalledTimes(
        status === 200 ? 1 : 0,
      );
    },
  );

  it("fails before opening a transaction if hashing fails", async () => {
    vi.spyOn(bcrypt, "hash").mockRejectedValueOnce(
      new Error("hash failed") as never,
    );
    await expect(createAgencySignup(input, "qr")).rejects.toThrow(
      "hash failed",
    );
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.tx.user.create).not.toHaveBeenCalled();
  });

  it.each(["email", "tax_id"] as const)(
    "rejects an existing %s without creating records",
    async (field) => {
      if (field === "email")
        mocks.tx.user.findFirst.mockResolvedValue({ id_user: 8 });
      else mocks.tx.$queryRaw.mockResolvedValue([{ id_agency: 9 }]);
      await expect(createAgencySignup(input, "landing")).rejects.toBeInstanceOf(
        AgencySignupConflict,
      );
      expect(mocks.tx.agency.create).not.toHaveBeenCalled();
      expect(committed).toHaveLength(0);
    },
  );

  it.each(["user", "agencyBillingConfig", "lead"] as const)(
    "commits nothing if creating %s fails",
    async (model) => {
      mocks.tx[model].create.mockRejectedValueOnce(
        new Error("database failed"),
      );
      await expect(createAgencySignup(input, "landing")).rejects.toThrow(
        "database failed",
      );
      expect(committed).toHaveLength(0);
    },
  );

  it("keeps QR referrals while saving the plan as structured data", async () => {
    await createAgencySignup({ ...input, referral_code: "Stand FIT" }, "qr");
    expect(mocks.tx.lead.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: "qr-autosignup",
        message: "[REF:Stand FIT]",
      }),
    });
    expect(mocks.tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(mocks.tx.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: "ana@example.com", mode: "insensitive" } },
      select: { id_user: true },
    });
  });
});
