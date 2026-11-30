"use client";

import { useEffect, useRef, useState } from "react";
import {
  GroupApiRequestError,
  GROUP_FISCAL_REQUEST_TIMEOUT_MS,
  requestGroupApi,
} from "@/lib/groups/clientApi";
import type { CreditNoteRequest } from "@/services/creditNotes";
import { createInvoiceRequestKey } from "@/utils/invoiceRequestKey";

type PendingNote = CreditNoteRequest & { idempotencyKey: string };
type NoteResult = {
  success: true;
  creditNote: { id_credit_note: number; public_id: string };
};

function readSavedAttempt(storageKey: string): PendingNote | null {
  try {
    const saved = JSON.parse(
      localStorage.getItem(storageKey) ?? "null",
    ) as PendingNote | null;
    if (
      saved &&
      typeof saved.idempotencyKey === "string" &&
      saved.idempotencyKey.length >= 16 &&
      Number.isSafeInteger(saved.invoiceId) &&
      saved.invoiceId > 0 &&
      (saved.tipoNota === 3 || saved.tipoNota === 8)
    )
      return saved;
  } catch {
    // Recovery can still use the current page's pending request.
  }
  return null;
}

export function useGroupCreditNoteAttempt(
  groupDbId: number | undefined,
  groupId: string,
  token: string | null,
) {
  const storageKey = groupDbId ? `ofistur:group-credit-note:${groupDbId}` : "";
  const current = useRef<{ storageKey: string; attempt: PendingNote | null }>({
    storageKey: "",
    attempt: null,
  });
  const inFlight = useRef(false);
  const [pendingState, setPendingState] = useState(current.current);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!storageKey) return;
    const sync = () => {
      current.current = { storageKey, attempt: readSavedAttempt(storageKey) };
      setPendingState(current.current);
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey && !inFlight.current) sync();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storageKey]);

  async function submit(data?: Omit<CreditNoteRequest, "idempotencyKey">) {
    if (!storageKey || !token || inFlight.current) return;
    const remembered =
      current.current.storageKey === storageKey
        ? current.current.attempt
        : null;
    const pending = readSavedAttempt(storageKey) ?? remembered;
    const attempt =
      pending ??
      (data && { ...data, idempotencyKey: createInvoiceRequestKey() });
    if (!attempt) return;

    current.current = { storageKey, attempt };
    setPendingState(current.current);
    try {
      localStorage.setItem(storageKey, JSON.stringify(attempt));
    } catch {
      // Keep the same key in memory if storage is unavailable.
    }

    function clearAttempt() {
      if (
        current.current.storageKey === storageKey &&
        current.current.attempt?.idempotencyKey === attempt?.idempotencyKey
      ) {
        current.current = { storageKey, attempt: null };
        setPendingState(current.current);
      }
      try {
        if (
          readSavedAttempt(storageKey)?.idempotencyKey ===
          attempt?.idempotencyKey
        ) {
          localStorage.removeItem(storageKey);
        }
      } catch {
        // Clearing storage is best effort.
      }
    }

    inFlight.current = true;
    setSubmitting(true);
    try {
      // Keep the explicit token for sessions where the cookie is unavailable.
      const result = await requestGroupApi<NoteResult>(
        `/api/groups/${encodeURIComponent(groupId)}/finance/credit-notes`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(attempt),
        },
        "No pudimos confirmar la nota de crédito.",
        { timeoutMs: GROUP_FISCAL_REQUEST_TIMEOUT_MS },
      );
      if (
        !result.success ||
        !result.creditNote?.id_credit_note ||
        !result.creditNote.public_id
      ) {
        throw new Error("No pudimos confirmar la nota de crédito.");
      }
      clearAttempt();
      return result.creditNote;
    } catch (error) {
      if (error instanceof GroupApiRequestError && error.canStartAgain === true)
        clearAttempt();
      throw error;
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  return {
    pending:
      pendingState.storageKey === storageKey ? pendingState.attempt : null,
    submitting,
    submit,
  };
}
