import { afterEach, expect, it, vi } from "vitest";
import { websitesRequest } from "@/utils/websitesApi";
afterEach(() => { vi.unstubAllGlobals(); });
it("keeps structured conflict codes and safe details for a recoverable edit", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            error: "Otra sesión guardó cambios.",
            code: "revision-conflict",
            details: ["Revisá la versión."],
          }),
          { status: 409 },
        ),
      ),
  );
  await expect(
    websitesRequest("/api/websites", { action: "save" }),
  ).rejects.toMatchObject({
    status: 409,
    code: "revision-conflict",
    message: "Otra sesión guardó cambios. Revisá la versión.",
  });
});
it("rejects malformed successful responses instead of treating them as empty data", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response("<html>Unexpected</html>", { status: 200 }),
      ),
  );
  await expect(websitesRequest("/api/websites")).rejects.toMatchObject({
    status: 502,
    code: "invalid-response",
  });
});
it("reports a failed connection without dropping the caller's draft", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
  );
  await expect(websitesRequest("/api/websites")).rejects.toMatchObject({
    status: 0,
    code: "network-error",
  });
});
it("preserves intentional aborts so closing a view is not shown as an error", async () => {
  const aborted = new DOMException("Aborted", "AbortError");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(aborted));
  await expect(websitesRequest("/api/websites")).rejects.toBe(aborted);
});
