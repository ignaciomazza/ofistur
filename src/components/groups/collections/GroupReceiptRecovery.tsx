"use client";

import { useState } from "react";
import { toast } from "react-toastify";
import type {
  GroupReceiptAttemptResult,
  useGroupReceiptAttempts,
} from "./useGroupReceiptAttempts";

type Props = {
  groupId: string;
  attempts: ReturnType<typeof useGroupReceiptAttempts>;
  canSubmit: boolean;
  onConfirmed: () => void;
  onResume: () => void;
};

const buttonClass =
  "rounded-full border border-current/40 px-3 py-1 font-medium transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-amber-800/40";

export default function GroupReceiptRecovery({
  groupId,
  attempts,
  canSubmit,
  onConfirmed,
  onResume,
}: Props) {
  const [missingKey, setMissingKey] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<GroupReceiptAttemptResult | null>(
    null,
  );

  function confirm(result: GroupReceiptAttemptResult) {
    setConfirmed(result);
    onConfirmed();
  }

  async function lookup(key: string) {
    try {
      setMissingKey(null);
      const result = await attempts.lookup(key);
      if (result) confirm(result);
      else setMissingKey(key);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No pudimos consultar el cobro.",
      );
    }
  }

  async function retry(key: string) {
    try {
      confirm(await attempts.retry(key));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No pudimos confirmar el cobro.",
      );
    }
  }

  const receipt = confirmed?.receipt;
  const reversed =
    receipt && confirmed.reversed_receipt_ids?.includes(receipt.id_receipt);
  const receiptLabel =
    receipt?.receipt_number ?? `N.º interno ${receipt?.id_receipt}`;
  if (!attempts.pendingKeys.length && !receipt) return null;
  return (
    <aside
      aria-label="Recuperación de cobros"
      className="space-y-3 rounded-2xl border border-amber-300/80 bg-amber-50/60 px-4 py-3 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
    >
      {receipt ? (
        <p role="status">
          {reversed ? (
            `El recibo ${receiptLabel} fue emitido y luego anulado.`
          ) : (
            <>
              Cobro confirmado.{" "}
              <a
                href={`/api/groups/${encodeURIComponent(groupId)}/finance/receipts/${receipt.id_receipt}/pdf`}
                target="_blank"
                rel="noreferrer"
                className="font-semibold underline underline-offset-2"
              >
                Descargar recibo {receiptLabel}
              </a>
            </>
          )}
        </p>
      ) : null}
      {attempts.pendingKeys.length ? (
        <p className="font-semibold">Cobros pendientes de confirmación</p>
      ) : null}
      {attempts.pendingKeys.map((key) => (
        <div key={key} className="space-y-2">
          <p className="break-all text-xs">Identificador {key}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass}
              disabled={attempts.busyKey !== null}
              onClick={() => void lookup(key)}
            >
              Consultar cobro
            </button>
            {canSubmit && attempts.canRetry(key) ? (
              <button
                type="button"
                className={buttonClass}
                disabled={attempts.busyKey !== null}
                onClick={() => void retry(key)}
              >
                Reintentar el mismo envío
              </button>
            ) : null}
            {canSubmit && missingKey === key && !attempts.canRetry(key) ? (
              <button
                type="button"
                className={buttonClass}
                disabled={attempts.busyKey !== null}
                onClick={() => {
                  attempts.resume(key);
                  onResume();
                }}
              >
                Volver a cargar con este identificador
              </button>
            ) : null}
          </div>
          {missingKey === key ? (
            <p role="status">
              Todavía no hay un cobro confirmado con este identificador.
            </p>
          ) : null}
          {attempts.resumeKey === key ? (
            <p role="status">
              El formulario usará este identificador al guardar.
            </p>
          ) : null}
        </div>
      ))}
    </aside>
  );
}
