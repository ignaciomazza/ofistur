import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/services/users/agencySignup", () => ({
  createAgencySignup: mocks.create,
  AgencySignupConflict: class extends Error {
    constructor(
      public readonly field: "email" | "tax_id",
      message: string,
    ) {
      super(message);
    }
  },
}));

import signup from "@/pages/api/signup";
import qrSignup from "@/pages/api/qr-signup";
import { AgencySignupConflict } from "@/services/users/agencySignup";
import { consumeSignupAttempt } from "@/lib/signupRequest";

const valid = {
  name: "Ana Pérez",
  agency: "Agencia de ejemplo",
  legal_name: "Agencia de ejemplo SA",
  tax_id: "30-12345678-1",
  email: " ANA@Example.COM ",
  password: "Elegida2026!",
  plan_key: "medio",
};
let requestId = 0;
function request(overrides: Record<string, unknown> = {}) {
  return {
    method: "POST",
    headers: {
      host: "ofistur.test",
      origin: "https://ofistur.test",
      "content-type": "application/json",
    },
    socket: { remoteAddress: `test-client-${++requestId}` },
    body: valid,
    ...overrides,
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

describe("public signup endpoints", () => {
  beforeEach(() => {
    mocks.create.mockReset();
    mocks.create.mockResolvedValue({
      email: "ana@example.com",
      plan_key: "medio",
    });
  });

  it.each([
    ["landing", signup],
    ["qr", qrSignup],
  ] as const)(
    "uses the shared secure flow for %s without returning credentials",
    async (source, handler) => {
      const { res, http } = response();
      await handler(request(), http);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: "ana@example.com",
          tax_id: "30123456781",
          plan_key: "medio",
        }),
        source,
      );
      expect(res.json).toHaveBeenCalledWith({
        ok: true,
        email: "ana@example.com",
        plan_key: "medio",
      });
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
      expect(JSON.stringify(res.json.mock.calls)).not.toContain(valid.password);
    },
  );

  it.each(["GET", "PUT", "DELETE"])("rejects %s", async (method) => {
    const { res, http } = response();
    await signup(request({ method }), http);
    expect(res.status).toHaveBeenCalledWith(405);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects requests from another origin", async () => {
    const req = request();
    req.headers.origin = "https://another.example";
    const { res, http } = response();
    await signup(req, http);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects non-JSON requests", async () => {
    const req = request();
    req.headers["content-type"] = "text/plain";
    const { res, http } = response();
    await signup(req, http);
    expect(res.status).toHaveBeenCalledWith(415);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    { password: "simple" },
    { tax_id: "30123456789" },
    { email: "invalid" },
    { plan_key: "free" },
    { role: "desarrollador" },
    { id_agency: 42 },
    { website: "bot" },
  ])("rejects invalid or tampered registration data", async (changes) => {
    const { res, http } = response();
    await signup(request({ body: { ...valid, ...changes } }), http);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each(["email", "tax_id"] as const)(
    "reports a duplicate %s clearly",
    async (field) => {
      mocks.create.mockRejectedValueOnce(
        new AgencySignupConflict(field, "Ya está registrado."),
      );
      const { res, http } = response();
      await signup(request(), http);
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Ya está registrado.",
        field,
      });
    },
  );

  it("handles a database uniqueness race without returning internal errors", async () => {
    mocks.create.mockRejectedValueOnce({
      code: "P2002",
      message: "Internal constraint details",
    });
    const { res, http } = response();
    await signup(request(), http);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("constraint");
  });

  it("does not expose hashing, credentials or database diagnostics on failure", async () => {
    mocks.create.mockRejectedValueOnce(
      new Error(`Database password=${valid.password}`),
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { res, http } = response();
      await signup(request(), http);
      expect(res.status).toHaveBeenCalledWith(503);
      expect(
        JSON.stringify([res.json.mock.calls, log.mock.calls]),
      ).not.toContain(valid.password);
    } finally {
      log.mockRestore();
    }
  });

  it("shares the attempt limit across landing and QR", async () => {
    const req = request();
    for (let index = 0; index < 5; index++) await signup(req, response().http);
    const { res, http } = response();
    await qrSignup(req, http);
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.setHeader).toHaveBeenCalledWith(
      "Retry-After",
      expect.any(String),
    );
    expect(mocks.create).toHaveBeenCalledTimes(5);
  });

  it("allows attempts again after the rate-limit window", () => {
    for (let index = 0; index < 5; index++)
      expect(consumeSignupAttempt("window-test", 1000)).toBe(0);
    expect(consumeSignupAttempt("window-test", 1001)).toBeGreaterThan(0);
    expect(consumeSignupAttempt("window-test", 901001)).toBe(0);
  });
});
