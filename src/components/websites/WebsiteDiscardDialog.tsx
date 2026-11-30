"use client";

import { useEffect, useId, useRef } from "react";
import styles from "./WebsiteDiscardDialog.module.css";

export function WebsiteDiscardDialog({
  open,
  onCancel,
  onDiscard,
  description = "Hay cambios sin guardar en este paquete.",
}: {
  open: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  description?: string;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) {
      node.showModal();
      continueButton.current?.focus();
    } else if (!open && node.open) node.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id={titleId}>¿Descartar los cambios?</h2>
      <p>{description}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={onDiscard}>
          Descartar cambios
        </button>
        <button
          ref={continueButton}
          type="button"
          className={styles.primary}
          onClick={onCancel}
        >
          Seguir editando
        </button>
      </div>
    </dialog>
  );
}
