"use client";

export function createInvoiceRequestKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `invoice-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random()
    .toString(36)
    .slice(2)}`;
}

export function invoiceRequestStorageKey(bookingId: number | string): string {
  return `ofistur:invoice-request:${bookingId}`;
}

export function readStoredInvoiceRequestKey(
  bookingId: number | string,
): string | null {
  try {
    return window.localStorage.getItem(invoiceRequestStorageKey(bookingId));
  } catch {
    return null;
  }
}

export function storeInvoiceRequestKey(
  bookingId: number | string,
  value: string | null,
): void {
  try {
    const key = invoiceRequestStorageKey(bookingId);
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // El estado durable del servidor sigue protegiendo el intento actual.
  }
}

/** Keep the identity of an unchanged operation across a reload after a lost response. */
export function getOrCreateOperationRequestKey(
  source: string,
  fingerprint: string,
): string {
  const namespace = `operation:${source}`;
  const stored = readStoredInvoiceRequestKey(namespace);
  if (stored) {
    try {
      const value = JSON.parse(stored) as {
        fingerprint?: unknown;
        key?: unknown;
      };
      if (
        value.fingerprint === fingerprint &&
        typeof value.key === "string" &&
        value.key.length >= 16
      )
        return value.key;
    } catch {
      /* A previous or invalid browser value cannot identify this operation. */
    }
  }
  const key = createInvoiceRequestKey();
  storeInvoiceRequestKey(namespace, JSON.stringify({ fingerprint, key }));
  return key;
}
