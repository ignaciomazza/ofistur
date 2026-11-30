import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getOrCreateOperationRequestKey,
  invoiceRequestStorageKey,
  storeInvoiceRequestKey,
  readStoredInvoiceRequestKey,
} from "@/utils/invoiceRequestKey";

describe("financial operation identity across browser retries", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("keeps the same plan operation after the component state is lost", () => {
    const first = getOrCreateOperationRequestKey(
      "group-payment-plan:12",
      "same-validated-plan",
    );
    expect(
      getOrCreateOperationRequestKey(
        "group-payment-plan:12",
        "same-validated-plan",
      ),
    ).toBe(first);
    expect(
      getOrCreateOperationRequestKey("group-payment-plan:12", "changed-plan"),
    ).not.toBe(first);
    expect(
      getOrCreateOperationRequestKey(
        "group-payment-plan:13",
        "same-validated-plan",
      ),
    ).not.toBe(first);
  });
  it("preserves the exact storage keys used by reservation invoice recovery", () => {
    expect(invoiceRequestStorageKey(12)).toBe("ofistur:invoice-request:12");
    storeInvoiceRequestKey(12, "invoice-request-existing");
    getOrCreateOperationRequestKey("group-payment-plan:12", "plan");
    expect(readStoredInvoiceRequestKey(12)).toBe("invoice-request-existing");
  });
});
