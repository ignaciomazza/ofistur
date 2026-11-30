"use client";

import type { KeyboardEvent, MouseEvent, PointerEvent, RefObject } from "react";
import { createPortal } from "react-dom";
import type {
  WebsiteDragPoint,
  WebsiteDragRect,
  WebsiteDrop,
} from "@/lib/websites/drag-drop";
import styles from "./WebsiteCanvasDragLayer.module.css";

export type WebsiteDragFeedback = {
  active: boolean;
  sourceId: string;
  sourceLabel: string;
  mode: "pointer" | "keyboard";
  point: WebsiteDragPoint;
  drop: WebsiteDrop | null;
  valid: boolean;
  noop: boolean;
  label: string;
  marker: WebsiteDragRect | null;
  highlight: WebsiteDragRect | null;
};

export function WebsiteCanvasDragLayer({
  handle,
  feedback,
  status,
  instructionsId,
  handleRef,
  onStart,
  onKeyDown,
  onClick,
}: {
  handle: { id: string; label: string; left: number; top: number } | null;
  feedback: WebsiteDragFeedback | null;
  status: string;
  instructionsId: string;
  handleRef: RefObject<HTMLButtonElement>;
  onStart: (id: string, event: PointerEvent<HTMLElement>) => void;
  onKeyDown: (id: string, event: KeyboardEvent<HTMLButtonElement>) => void;
  onClick: (id: string, event: MouseEvent<HTMLButtonElement>) => void;
}) {
  if (typeof document === "undefined") return null;
  const active = feedback?.active;
  const rect = (value: WebsiteDragRect) => ({
    left: value.left,
    top: value.top,
    width: value.width,
    height: value.height,
  });
  return createPortal(
    <>
      <span id={instructionsId} className={styles.srOnly}>
        Arrastrá el bloque para moverlo. Con teclado: Espacio inicia, arriba y
        abajo ordenan, derecha entra a un contenedor, izquierda sale, Enter
        confirma y Escape cancela.
      </span>
      <span
        className={styles.srOnly}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {status}
      </span>
      {handle && (
        <button
          ref={handleRef}
          type="button"
          data-website-drag-ui
          data-website-drag-handle={handle.id}
          className={`${styles.handle} ${active ? styles.grabbing : ""}`}
          style={{ left: handle.left, top: handle.top }}
          aria-label={`Arrastrar ${handle.label}`}
          aria-describedby={instructionsId}
          aria-pressed={Boolean(active)}
          onPointerDown={(event) => onStart(handle.id, event)}
          onKeyDown={(event) => onKeyDown(handle.id, event)}
          onClick={(event) => onClick(handle.id, event)}
        >
          <svg
            width="12"
            height="18"
            viewBox="0 0 12 18"
            fill="currentColor"
            aria-hidden="true"
          >
            {[4, 9, 14].map((cy) => (
              <g key={cy}>
                <circle cx="4" cy={cy} r="1.1" />
                <circle cx="8" cy={cy} r="1.1" />
              </g>
            ))}
          </svg>
          {!active && (
            <span className={styles.handleLabel}>{handle.label}</span>
          )}
        </button>
      )}
      {active && (
        <>
          {feedback.highlight && (
            <div
              aria-hidden="true"
              data-website-drop-container={feedback.drop?.parentId ?? "page"}
              className={`${styles.highlight} ${!feedback.valid ? styles.invalidHighlight : ""}`}
              style={rect(feedback.highlight)}
            />
          )}
          {feedback.valid && feedback.marker && (
            <div
              aria-hidden="true"
              data-website-drop-marker
              data-drop-parent={feedback.drop?.parentId ?? "page"}
              data-drop-index={feedback.drop?.index}
              className={`${styles.marker} ${feedback.noop ? styles.noop : ""}`}
              style={rect(feedback.marker)}
            />
          )}
          <div
            aria-hidden="true"
            data-website-drag-ui
            className={`${styles.ghost} ${!feedback.valid ? styles.invalid : ""}`}
            style={{
              left: Math.max(
                8,
                Math.min(feedback.point.x + 18, window.innerWidth - 270),
              ),
              top: Math.max(
                8,
                Math.min(feedback.point.y + 18, window.innerHeight - 90),
              ),
            }}
          >
            <strong>{feedback.sourceLabel}</strong>
            <span>{feedback.label}</span>
            {feedback.mode === "keyboard" && (
              <small>
                ↑ ↓ ordenar · → entrar · ← salir · Enter soltar · Esc cancelar
              </small>
            )}
          </div>
        </>
      )}
    </>,
    document.body,
  );
}
