"use client";
import { useCallback, useEffect, useRef, useState } from "react";
export function useWebsiteEditorWorkspace() {
  const [mobile, setMobile] = useState(false);
  const [panel, setPanel] = useState<
    "structure" | "insert" | "pages" | "history"
  >("structure");
  const [mobilePanel, setMobilePanel] = useState<"left" | "right" | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!mobilePanel) return;
    const query = window.matchMedia("(max-width: 900px)");
    if (!query.matches) return;
    const opener = window.document.activeElement;
    const drawer = window.document.querySelector<HTMLElement>(
      `[data-website-panel="${mobilePanel}"]`,
    );
    const previous = window.document.body.style.overflow;
    window.document.body.style.overflow = "hidden";
    const focusFrame = requestAnimationFrame(() => {
      drawer?.querySelector<HTMLButtonElement>("[data-panel-close]")?.focus();
    });
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobilePanel(null);
      }
      if (event.key !== "Tab" || !drawer) return;
      const controls = Array.from(
        drawer.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]',
        ),
      ).filter((node) => node.getClientRects().length > 0);
      const first = controls[0],
        last = controls.at(-1);
      if (event.shiftKey && window.document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && window.document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    const resize = () => {
      if (!query.matches) setMobilePanel(null);
    };
    window.document.addEventListener("keydown", keydown);
    query.addEventListener("change", resize);
    return () => {
      cancelAnimationFrame(focusFrame);
      window.document.body.style.overflow = previous;
      window.document.removeEventListener("keydown", keydown);
      query.removeEventListener("change", resize);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [mobilePanel]);
  const focusText = useCallback((id: string, selectAll = false) => {
    requestAnimationFrame(() => {
      const editor = canvasRef.current?.querySelector<HTMLElement>(
        `[data-website-text-editor="${id}"]`,
      );
      if (!editor) return;
      editor.focus();
      if (selectAll) {
        const range = window.document.createRange();
        range.selectNodeContents(editor);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    });
  }, []);

  return {
    mobile,
    setMobile,
    panel,
    setPanel,
    mobilePanel,
    setMobilePanel,
    canvasRef,
    regionRef,
    focusText,
  };
}
export type WebsiteEditorWorkspace = ReturnType<
  typeof useWebsiteEditorWorkspace
>;
