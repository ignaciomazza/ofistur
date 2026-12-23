import Afip from "@afipsdk/afip.js";
import { describe, expect, it, vi } from "vitest";
import { ArcaConnectionError, arcaRequest } from "@/services/afip/arcaRequest";
import { resolveSalesPoint } from "@/services/afip/salesPoints";
import type { AfipClient } from "@/services/afip/afipConfig";

describe("ARCA transport", () => {
  it.each(["socket hang up", "timeout of 30000ms exceeded"])(
    "keeps the original SDK error without an HTTP response (%s)",
    async (message) => {
      // Exercise the SDK interceptor, replacing only its network adapter.
      const sdk = new Afip({ CUIT: 20000000001, production: false, access_token: "test-only" });
      const { AdminClient } = sdk as unknown as {
        AdminClient: { defaults: { adapter: () => Promise<never> } };
      };
      const adapter = vi.fn().mockRejectedValue(new Error(message));
      AdminClient.defaults.adapter = adapter;
      await expect(sdk.ElectronicBilling.getServerStatus()).rejects.toThrow(message);
      await expect(resolveSalesPoint(sdk as unknown as AfipClient, 3))
        .rejects.toThrow(ArcaConnectionError);
      expect(adapter).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps an actual empty sales point list distinct from a lost connection", async () => {
    const client = { ElectronicBilling: { getSalesPoints: async () => [] } };
    await expect(resolveSalesPoint(client as unknown as AfipClient, null))
      .rejects.toThrow("Falta punto de venta");
  });

  it.each([{ code: 10016 }, { code: "10018" }, { status: 401 }])(
    "preserves confirmed provider errors (%o)",
    async (fields) => {
      const error = Object.assign(new Error("Rechazo"), fields);
      await expect(arcaRequest(Promise.reject(error), "pending")).rejects.toBe(error);
    },
  );
});
