"use client";

import { useEffect, useRef, useState } from "react";
import { GroupApiRequestError, requestGroupApi } from "@/lib/groups/clientApi";
import {
  createInvoiceRequestKey,
  invoiceRequestStorageKey,
} from "@/utils/invoiceRequestKey";

export type GroupReceiptAttemptResult = {
  receipt?: { id_receipt: number; receipt_number?: string };
  reversed_receipt_ids?: number[];
};

const isKey = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(value);

function readStoredKeys(prefix: string) {
  try {
    return Object.keys(window.localStorage)
      .filter((name) => name.startsWith(prefix))
      .map((name) => name.slice(prefix.length))
      .filter(isKey);
  } catch {
    return [];
  }
}

function readLegacyKey(raw: string | null): string | null {
  try {
    const key: unknown = JSON.parse(raw ?? "null")?.key;
    return isKey(key) ? key : null;
  } catch {
    return null;
  }
}

export function useGroupReceiptAttempts(
  groupId: number | undefined,
  groupParam: string,
) {
  const prefix = groupId ? `ofistur:group-receipt-attempt:${groupId}:` : "";
  const endpoint = `/api/groups/${encodeURIComponent(groupParam)}/finance/receipts`;
  const scope = useRef("");
  const payloads = useRef(new Map<string, string>());
  const busy = useRef(false);
  const [pendingKeys, setPendingKeys] = useState<string[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [resumeKey, setResumeKey] = useState<string | null>(null);

  useEffect(() => {
    scope.current = prefix;
    payloads.current.clear();
    busy.current = false;
    setBusyKey(null);
    setResumeKey(null);
    if (!prefix) {
      setPendingKeys([]);
      return;
    }

    // Preserve keys issued by the prior operator-credit form and remove its stored payloads.
    const legacyPrefix = invoiceRequestStorageKey(
      `operation:group-receipt:${groupParam}:`,
    );
    try {
      for (const name of Object.keys(window.localStorage)) {
        if (!name.startsWith(legacyPrefix)) continue;
        const key = readLegacyKey(window.localStorage.getItem(name));
        if (key) window.localStorage.setItem(prefix + key, "1");
        window.localStorage.removeItem(name);
      }
    } catch {
      // In-memory recovery is available when browser storage is disabled.
    }
    const sync = () =>
      setPendingKeys([
        ...new Set([...readStoredKeys(prefix), ...payloads.current.keys()]),
      ]);
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [prefix, groupParam]);

  function persist(key: string, serialized: string) {
    payloads.current.set(key, serialized);
    try {
      window.localStorage.setItem(prefix + key, "1");
    } catch {
      // The current tab still has the exact request.
    }
    setPendingKeys((current) => [...new Set([...current, key])]);
  }

  function complete(key: string) {
    try {
      window.localStorage.removeItem(prefix + key);
    } catch {
      // The server still retains the result by key.
    }
    if (scope.current !== prefix) return;
    payloads.current.delete(key);
    setPendingKeys((current) => current.filter((value) => value !== key));
    setResumeKey((current) => (current === key ? null : current));
  }

  async function run<T>(key: string, operation: () => Promise<T>) {
    if (busy.current) throw new Error("Ya hay un cobro en proceso.");
    busy.current = true;
    setBusyKey(key);
    try {
      return await operation();
    } finally {
      if (scope.current === prefix) {
        busy.current = false;
        setBusyKey(null);
      }
    }
  }

  async function post(key: string, serialized: string) {
    return run(key, async () => {
      persist(key, serialized);
      try {
        const result = await requestGroupApi<GroupReceiptAttemptResult>(
          endpoint,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...JSON.parse(serialized),
              request_key: key,
            }),
          },
          "No pudimos confirmar el cobro.",
        );
        if (!result.receipt?.id_receipt)
          throw new Error("No pudimos confirmar el recibo.");
        complete(key);
        return result;
      } catch (error) {
        if (
          error instanceof GroupApiRequestError &&
          ((error.status === 400 && error.code?.startsWith("GROUP_")) ||
            error.code === "GROUP_FINANCE_PAYMENT_SELECTION_CHANGED" ||
            error.code === "GROUP_FINANCE_PAYMENT_ALREADY_SETTLED")
        ) {
          // These are server rejections of the transaction, with no effects to recover.
          complete(key);
        }
        throw error;
      }
    });
  }

  async function submit(payload: object) {
    if (!prefix || scope.current !== prefix)
      throw new Error("Cargando la identificación de la grupal.");
    const serialized = JSON.stringify(payload);
    const open = [...new Set([...readStoredKeys(prefix), ...pendingKeys])];
    const same = open.find((key) => payloads.current.get(key) === serialized);
    const resume = resumeKey && open.includes(resumeKey) ? resumeKey : null;
    if (!same && !resume && open.length) {
      setPendingKeys(open);
      throw new Error(
        "Consultá el intento de cobro pendiente antes de iniciar otro.",
      );
    }
    return post(same ?? resume ?? createInvoiceRequestKey(), serialized);
  }

  async function lookup(key: string) {
    return run(key, async () => {
      try {
        const result = await requestGroupApi<GroupReceiptAttemptResult>(
          `${endpoint}?request_key=${encodeURIComponent(key)}`,
          { credentials: "include", cache: "no-store" },
          "No pudimos consultar el cobro.",
        );
        if (!result.receipt?.id_receipt)
          throw new Error("No pudimos confirmar el recibo.");
        complete(key);
        return result;
      } catch (error) {
        if (error instanceof GroupApiRequestError) {
          if (error.code === "GROUP_COLLECTION_REQUEST_NOT_FOUND") return null;
          if (error.code === "GROUP_RECEIPT_REQUEST_REVERSED") complete(key);
        }
        throw error;
      }
    });
  }

  return {
    pendingKeys,
    busyKey,
    submit,
    lookup,
    canRetry: (key: string) => payloads.current.has(key),
    retry: (key: string) => {
      const serialized = payloads.current.get(key);
      if (!serialized)
        throw new Error("Volvé a cargar el cobro con el mismo identificador.");
      return post(key, serialized);
    },
    resume: setResumeKey,
    resumeKey,
  };
}
