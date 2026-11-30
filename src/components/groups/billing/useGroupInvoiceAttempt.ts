"use client";

import { useEffect, useRef, useState } from "react";
import {
  GROUP_FISCAL_REQUEST_TIMEOUT_MS,
  GroupApiRequestError,
  requestGroupApi,
} from "@/lib/groups/clientApi";
import type { Invoice } from "@/types";
import { getInvoiceCae } from "@/utils/invoiceFiscalAuthorization";
import {
  createInvoiceRequestKey,
  readStoredInvoiceRequestKey,
  storeInvoiceRequestKey,
} from "@/utils/invoiceRequestKey";

type PendingInvoice = {
  requestKey: string;
  passengerId: number;
  canResubmit?: boolean;
};
type StoredAttempt = { storageKey: string; pending: PendingInvoice | null };
type InvoiceRequest = Record<string, unknown> & { passengerId: number };
type InvoiceResponse = {
  success?: boolean;
  complete?: boolean;
  canStartAgain?: boolean;
  attemptStatus?: string;
  message?: string;
  invoices?: Invoice[];
};

function readAttempt(storageKey: string): PendingInvoice | null {
  try {
    const saved = JSON.parse(
      localStorage.getItem(storageKey) ?? "null",
    ) as PendingInvoice | null;
    if (
      saved &&
      typeof saved.requestKey === "string" &&
      saved.requestKey.length >= 16 &&
      Number.isSafeInteger(saved.passengerId) &&
      saved.passengerId > 0
    )
      return saved;
  } catch {
    // The current page can still recover using its in-memory key.
  }
  return null;
}

export function useGroupInvoiceAttempt(
  groupDbId: number | undefined,
  groupId: string,
  token: string | null,
  passengerId: number | undefined,
) {
  const storageKey =
    groupDbId && passengerId
      ? `ofistur:group-invoice:${groupDbId}:${passengerId}`
      : "";
  const legacySource = `group:${groupId}:passenger:${passengerId}`;
  const attemptsInMemory = useRef(new Map<string, PendingInvoice>());
  const inFlight = useRef(new Set<string>());
  const [attemptState, setAttemptState] = useState<StoredAttempt>({
    storageKey: "",
    pending: null,
  });
  const [submittingKeys, setSubmittingKeys] = useState<Set<string>>(
    () => new Set(),
  );

  function readPending() {
    return (
      readAttempt(storageKey) ??
      attemptsInMemory.current.get(storageKey) ??
      null
    );
  }

  useEffect(() => {
    if (!storageKey || !passengerId) return;
    const oldKey = readStoredInvoiceRequestKey(legacySource);
    const pending =
      readAttempt(storageKey) ??
      attemptsInMemory.current.get(storageKey) ??
      (oldKey && oldKey.length >= 16
        ? { requestKey: oldKey, passengerId }
        : null);
    if (pending) attemptsInMemory.current.set(storageKey, pending);
    setAttemptState({ storageKey, pending });
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey && !inFlight.current.has(storageKey)) {
        const saved = readAttempt(storageKey);
        if (saved) attemptsInMemory.current.set(storageKey, saved);
        else attemptsInMemory.current.delete(storageKey);
        setAttemptState({ storageKey, pending: saved });
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storageKey, legacySource, passengerId]);

  async function submit(data?: InvoiceRequest) {
    if (
      !storageKey ||
      !token ||
      !passengerId ||
      inFlight.current.has(storageKey)
    )
      return;
    const pending = readPending();
    if (
      data &&
      (data.passengerId !== passengerId || (pending && !pending.canResubmit))
    ) {
      setAttemptState({ storageKey, pending });
      return;
    }
    const attempt =
      pending ??
      (data && { requestKey: createInvoiceRequestKey(), passengerId });
    if (!attempt) return;

    function remember(value: PendingInvoice) {
      attemptsInMemory.current.set(storageKey, value);
      setAttemptState((state) =>
        state.storageKey === storageKey
          ? { storageKey, pending: value }
          : state,
      );
      try {
        localStorage.setItem(storageKey, JSON.stringify(value));
      } catch {
        // The same key remains available while the page stays open.
      }
    }
    remember({ requestKey: attempt.requestKey, passengerId });

    function clearAttempt() {
      attemptsInMemory.current.delete(storageKey);
      setAttemptState((state) =>
        state.storageKey === storageKey &&
        state.pending?.requestKey === attempt?.requestKey
          ? { storageKey, pending: null }
          : state,
      );
      try {
        if (readAttempt(storageKey)?.requestKey === attempt?.requestKey) {
          localStorage.removeItem(storageKey);
        }
      } catch {
        // Storage may be unavailable.
      }
      if (readStoredInvoiceRequestKey(legacySource) === attempt?.requestKey) {
        storeInvoiceRequestKey(legacySource, null);
      }
    }

    const body = data
      ? { ...data, idempotencyKey: attempt.requestKey }
      : { action: "recover", requestKey: attempt.requestKey, passengerId };

    inFlight.current.add(storageKey);
    setSubmittingKeys(new Set(inFlight.current));
    try {
      const result = await requestGroupApi<InvoiceResponse>(
        `/api/groups/${encodeURIComponent(groupId)}/finance/invoices`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        },
        "No pudimos confirmar la emisión de la factura.",
        { timeoutMs: GROUP_FISCAL_REQUEST_TIMEOUT_MS },
      );
      const invoices = Array.isArray(result.invoices) ? result.invoices : [];
      const confirmed = invoices.filter(
        (invoice) =>
          invoice.id_invoice > 0 &&
          !invoice.is_internal &&
          invoice.travel_group_id === groupDbId &&
          invoice.travel_group_passenger_id === passengerId &&
          getInvoiceCae(invoice.payloadAfip),
      );
      const complete =
        result.success === true &&
        result.complete === true &&
        confirmed.length > 0 &&
        confirmed.length === invoices.length;
      if (result.attemptStatus === "NOT_FOUND") {
        remember({
          requestKey: attempt.requestKey,
          passengerId,
          canResubmit: true,
        });
      } else if (
        complete ||
        (result.canStartAgain === true && invoices.length === 0)
      ) {
        clearAttempt();
      }
      return {
        ...result,
        complete,
        invoices: confirmed,
        passengerId: attempt.passengerId,
      };
    } catch (error) {
      if (
        error instanceof GroupApiRequestError &&
        error.canStartAgain === true
      ) {
        clearAttempt();
      }
      throw error;
    } finally {
      inFlight.current.delete(storageKey);
      setSubmittingKeys(new Set(inFlight.current));
    }
  }

  return {
    ready: Boolean(storageKey) && attemptState.storageKey === storageKey,
    pending:
      attemptState.storageKey === storageKey ? attemptState.pending : null,
    submitting: submittingKeys.has(storageKey),
    submit,
  };
}
