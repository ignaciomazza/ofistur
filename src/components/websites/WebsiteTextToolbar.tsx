"use client";

import { WebsiteSelect } from "./WebsiteSelect";
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type {
  WebsiteDevice,
  WebsiteElement,
  WebsiteTextStyle,
  WebsiteTypography,
} from "@/types/websites";
import type { WebsiteTextPatch } from "@/lib/websites/text-responsive";
import styles from "./WebsiteTextToolbar.module.css";
import { WebsiteIcon } from "./WebsiteIcon";

type TextElement = Extract<WebsiteElement, { type: "text" | "button" }>;

function NumberControl({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  device,
}: {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  device: WebsiteDevice;
}) {
  const [draft, setDraft] = useState({
    device,
    text: value === undefined ? "" : String(value),
  });
  useEffect(
    () => setDraft({ device, text: value === undefined ? "" : String(value) }),
    [value, device],
  );
  const commit = () => {
    // Focus returns to the text on a device switch, before passive effects run.
    // Never commit a draft that was entered for the other device.
    if (draft.device !== device) return;
    const number = Number(draft.text);
    if (
      draft.text &&
      Number.isFinite(number) &&
      number >= min &&
      number <= max &&
      number !== value
    )
      onChange(number);
    else setDraft({ device, text: value === undefined ? "" : String(value) });
  };
  return (
    <input
      aria-label={label}
      title={label}
      type="number"
      min={min}
      max={max}
      step={step}
      value={
        draft.device === device
          ? draft.text
          : value === undefined
            ? ""
            : String(value)
      }
      placeholder="Mixto"
      onChange={(event) => {
        const next = event.target.value;
        setDraft({ device, text: next });
        if (
          next &&
          Number.isFinite(Number(next)) &&
          Number(next) >= min &&
          Number(next) <= max &&
          Number(next) !== value
        )
          onChange(Number(next));
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
}

export function WebsiteTextToolbar({
  device,
  onDeviceChange,
  textAlign,
  onAlign,
  element,
  editorRef,
  style,
  rangeSelected,
  onStyle,
  onChange,
  onClose,
}: {
  device: WebsiteDevice;
  onDeviceChange: (device: WebsiteDevice) => void;
  textAlign: WebsiteTypography["textAlign"];
  onAlign: (value: WebsiteTypography["textAlign"]) => void;
  element: TextElement;
  editorRef: RefObject<HTMLElement | null>;
  style: WebsiteTextStyle;
  rangeSelected: boolean;
  onStyle: (patch: WebsiteTextPatch) => void;
  onChange: (element: TextElement) => void;
  onClose: () => void;
}) {
  const [position, setPosition] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const textTag = element.type === "text" ? element.tag : "span";
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        let rect = editor.getBoundingClientRect();
        const selection = window.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (
          rect.height > window.innerHeight / 2 &&
          range &&
          !range.collapsed &&
          editor.contains(range.startContainer) &&
          editor.contains(range.endContainer)
        )
          rect = range.getBoundingClientRect();
        const canvas = editor
          .closest("[data-website-canvas]")
          ?.getBoundingClientRect();
        const width = Math.min(
          480,
          window.innerWidth - 24,
          Math.max(280, canvas?.width ?? 480),
        );
        const left = Math.max(
          12,
          Math.min(
            rect.left,
            (canvas?.right ?? window.innerWidth) - width,
            window.innerWidth - width - 12,
          ),
        );
        const height = toolbarRef.current?.getBoundingClientRect().height ?? 96;
        const header = editor
          .closest("[data-website-editor]")
          ?.querySelector("[data-website-toolbar]")
          ?.getBoundingClientRect();
        const minTop = Math.max(12, (header?.bottom ?? 0) + 8);
        const above = rect.top - height - 10;
        const top =
          above >= minTop
            ? above
            : Math.min(rect.bottom + 10, window.innerHeight - height - 12);
        setPosition(
          rect.bottom < 0 || rect.top > window.innerHeight
            ? null
            : { top: Math.max(minTop, top), left, width },
        );
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(editor);
    if (toolbarRef.current) observer.observe(toolbarRef.current);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    document.addEventListener("selectionchange", measure);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      document.removeEventListener("selectionchange", measure);
    };
  }, [editorRef, textTag, position?.width, device]);
  if (!position) return null;
  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Formato del texto"
      data-website-text-toolbar={element.id}
      className={styles.toolbar}
      style={position}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (
          !(next instanceof Node) ||
          (!event.currentTarget.contains(next) &&
            !editorRef.current?.contains(next) &&
            !(
              next instanceof Element &&
              next.closest("[data-website-select-popup]")
            ))
        )
          onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
          editorRef.current
            ?.closest<HTMLElement>("[data-website-element]")
            ?.focus();
        }
      }}
    >
      <div className={styles.row}>
        <span className={styles.deviceLabel}>
          <WebsiteIcon
            name={device === "desktop" ? "desktop" : "phone"}
            size={14}
          />
          {device === "desktop" ? "Computadora" : "Celular"}
        </span>
        <span className={styles.spacer} />
        <div
          className={styles.deviceButtons}
          role="group"
          aria-label="Vista del texto"
        >
          {(["desktop", "mobile"] as const).map((view) => (
            <button
              key={view}
              type="button"
              aria-label={`Editar texto en ${view === "desktop" ? "computadora" : "celular"}`}
              aria-pressed={device === view}
              title={view === "desktop" ? "Computadora" : "Celular"}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onDeviceChange(view)}
            >
              <WebsiteIcon
                name={view === "desktop" ? "desktop" : "phone"}
                size={15}
              />
            </button>
          ))}
        </div>
      </div>
      <div className={styles.row}>
        {element.type === "text" && (
          <WebsiteSelect
            compact
            aria-label="Jerarquía del texto"
            value={element.tag}
            onValueChange={(nextValue) =>
              onChange({
                ...element,
                tag: nextValue as "h1" | "h2" | "h3" | "p",
              })
            }
          >
            <option value="p">Párrafo</option>
            <option value="h1">Título 1</option>
            <option value="h2">Título 2</option>
            <option value="h3">Título 3</option>
          </WebsiteSelect>
        )}
        <WebsiteSelect
          compact
          aria-label="Tipografía del texto"
          value={style.fontFamily ?? ""}
          onValueChange={(nextValue) =>
            onStyle({ fontFamily: nextValue as "sans" | "serif" })
          }
        >
          <option value="" disabled>
            Mixta
          </option>
          <option value="sans">Sans serif</option>
          <option value="serif">Serif</option>
        </WebsiteSelect>
        <NumberControl
          device={device}
          label="Tamaño del texto"
          value={style.fontSize}
          min={10}
          max={120}
          onChange={(fontSize) => onStyle({ fontSize })}
        />
        <span className={styles.unit}>px</span>
        <button
          type="button"
          aria-label="Negrita"
          title="Negrita · ⌘/Ctrl+B"
          aria-pressed={(style.fontWeight ?? 400) >= 700}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() =>
            onStyle({
              fontWeight: (style.fontWeight ?? 400) >= 700 ? 400 : 700,
            })
          }
        >
          <b>B</b>
        </button>
        <button
          type="button"
          aria-label="Cursiva"
          title="Cursiva · ⌘/Ctrl+I"
          aria-pressed={style.italic ?? false}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onStyle({ italic: !style.italic })}
        >
          <i>I</i>
        </button>
        <input
          type="color"
          aria-label="Color del texto"
          title="Color del texto"
          value={style.color?.slice(0, 7) ?? "#172e35"}
          onInput={(event) => onStyle({ color: event.currentTarget.value })}
        />
      </div>
      <div className={styles.row}>
        <span className={styles.scope}>
          {rangeSelected ? "Selección" : "Texto completo"}
        </span>
        <span className={styles.spacer} />
        <span className={styles.unit}>Interlineado</span>
        <NumberControl
          device={device}
          label="Interlineado"
          value={style.lineHeight}
          min={0.8}
          max={3}
          step={0.05}
          onChange={(lineHeight) => onStyle({ lineHeight })}
        />
        <span className={styles.divider} />
        {(["left", "center", "right"] as const).map((alignment) => (
          <button
            key={alignment}
            type="button"
            aria-label={`Alinear texto a ${{ left: "la izquierda", center: "centro", right: "la derecha" }[alignment]}`}
            aria-pressed={textAlign === alignment}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onAlign(alignment)}
          >
            <WebsiteIcon
              name={
                alignment === "left"
                  ? "alignLeft"
                  : alignment === "right"
                    ? "alignRight"
                    : "alignCenter"
              }
              size={16}
            />
          </button>
        ))}
        <button
          type="button"
          aria-label="Cerrar formato de texto"
          title="Cerrar · Esc"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClose}
        >
          <WebsiteIcon name="close" size={16} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
