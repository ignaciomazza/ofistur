import type { NextApiRequest, NextApiResponse } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "@/pages/api/exchangeRate";

const executeRequest = vi.hoisted(() => vi.fn());
vi.mock("@/services/afip/afipConfig", () => ({
  getAfipFromRequest: async () => ({ ElectronicBilling: { executeRequest } }),
}));

async function queryRate() {
  const response = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
  await handler({} as NextApiRequest, response as unknown as NextApiResponse);
  return response;
}

describe("exchange rate shown in the invoice and credit note forms", () => {
  afterEach(() => {
    executeRequest.mockReset();
    vi.unstubAllEnvs();
  });

  it("does not substitute a different day's rate when the connection drops", async () => {
    vi.stubEnv("AFIP_ENV", "testing");
    executeRequest.mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValue({ ResultGet: { MonCotiz: "820" } });
    const response = await queryRate();
    expect(executeRequest).toHaveBeenCalledTimes(1);
    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json).toHaveBeenCalledWith({
      success: false, message: expect.stringContaining("ARCA"),
    });
  });

  it("still searches previous business days after a confirmed missing quote", async () => {
    executeRequest.mockRejectedValueOnce(Object.assign(new Error("(602) Sin resultados"), { code: 602 }))
      .mockResolvedValueOnce({ ResultGet: { MonCotiz: "1234.56" } });
    const response = await queryRate();
    expect(executeRequest).toHaveBeenCalledTimes(2);
    expect(response.json).toHaveBeenCalledWith({ success: true, rate: 1234.56 });
  });
});
