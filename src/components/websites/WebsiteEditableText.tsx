"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  WebsiteElement,
  WebsiteTextStyle,
  WebsiteTextValue,
  WebsiteDevice,
} from "@/types/websites";
import { type WebsiteTextRange } from "@/lib/websites/text";
import {
  applyWebsiteTextStyle,
  websiteTextSelectionForDevice,
  updateWebsiteTypography,
  websiteTypographyForDevice,
  type WebsiteTextPatch,
} from "@/lib/websites/text-responsive";
import {
  insertWebsitePlainText,
  readWebsiteTextDom,
  readWebsiteTextRange,
  restoreWebsiteTextRange,
  writeWebsiteTextDom,
} from "./website-text-dom";
import { WebsiteTextToolbar } from "./WebsiteTextToolbar";

type TextElement = Extract<WebsiteElement, { type: "text" | "button" }>;
type Props = {
  readOnlyContent?: boolean;
  device: WebsiteDevice;
  onDeviceChange: (device: WebsiteDevice) => void;
  element: TextElement;
  className?: string;
  selected: boolean;
  font: "sans" | "serif";
  busy: boolean;
  onSelect: (id: string) => void;
  onTextChange: (id: string, value: WebsiteTextValue) => void;
  onElementChange: (element: TextElement) => void;
  onHistory: (direction: "undo" | "redo") => void;
  onEditingEnd: () => void;
};

export function WebsiteEditableText({
  readOnlyContent = false,
  device,
  onDeviceChange,
  element,
  className,
  selected,
  font,
  busy,
  onSelect,
  onTextChange,
  onElementChange,
  onHistory,
  onEditingEnd,
}: Props) {
  const editorRef = useRef<HTMLElement | null>(null);
  const previousDevice = useRef(device);
  const composing = useRef(false);
  const bookmark = useRef<WebsiteTextRange | null>(null);
  const [selection, setSelection] = useState<WebsiteTextRange | null>(null);
  const [open, setOpen] = useState(false);
  const [base, setBase] = useState<WebsiteTextStyle>({});
  const Tag = element.type === "text" ? element.tag : "span";
  const maximum = element.type === "text" ? 10000 : 120;
  const valueKey = JSON.stringify({
    text: element.text,
    inlineStyles: element.inlineStyles,
  });
  const remember = useCallback(() => {
    if (readOnlyContent) {
      bookmark.current = null;
      setSelection(null);
      return;
    }
    if (!editorRef.current) return;
    const next = readWebsiteTextRange(editorRef.current);
    if (!next) return;
    bookmark.current = next;
    setSelection((current) =>
      current?.from === next.from && current?.to === next.to ? current : next,
    );
  }, [readOnlyContent]);

  // Keep the editable DOM uncontrolled while typing. Only an external document
  // change (formatting, undo or restore) rewrites it, preserving a text bookmark.
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor || composing.current) return;
    const incoming: WebsiteTextValue = JSON.parse(valueKey);
    if (JSON.stringify(readWebsiteTextDom(editor)) === JSON.stringify(incoming))
      return;
    const focused = document.activeElement === editor;
    const saved = readWebsiteTextRange(editor) ?? bookmark.current;
    writeWebsiteTextDom(editor, incoming);
    if (focused && saved) restoreWebsiteTextRange(editor, saved);
  }, [valueKey, Tag]);

  useEffect(() => {
    if (!selected) {
      setOpen(false);
      if (document.activeElement === editorRef.current)
        editorRef.current?.blur();
      return;
    }
    const changed = () => remember();
    document.addEventListener("selectionchange", changed);
    return () => document.removeEventListener("selectionchange", changed);
  }, [selected, remember]);

  useLayoutEffect(() => {
    const changedDevice = previousDevice.current !== device;
    previousDevice.current = device;
    const editor = editorRef.current;
    if (!changedDevice || !editor || !selected || !open) return;
    // Changing the canvas width can move this text off screen. Keep the editing
    // context visible and restore the character bookmark before the toolbar measures.
    editor.focus({ preventScroll: true });
    if (bookmark.current) restoreWebsiteTextRange(editor, bookmark.current);
    (
      editor.closest<HTMLElement>("[data-website-node]") ?? editor
    ).scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [device, selected, open]);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor || !selected) return;
    const measure = () => {
      const computed = getComputedStyle(editor);
      const size = Number.parseFloat(computed.fontSize);
      const rgb = computed.color.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      const color = rgb
        ? `#${rgb
            .slice(1, 4)
            .map((n) => Number(n).toString(16).padStart(2, "0"))
            .join("")}`
        : "#172e35";
      const next: WebsiteTextStyle = {
        fontFamily: element.appearance.fontFamily ?? font,
        fontWeight: Number.parseInt(computed.fontWeight) || 400,
        italic: computed.fontStyle === "italic",
        color,
        fontSize: Math.round(size),
        lineHeight:
          Math.round(
            (Number.parseFloat(computed.lineHeight) / size || 1.5) * 100,
          ) / 100,
      };
      setBase((current) =>
        JSON.stringify(current) === JSON.stringify(next) ? current : next,
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(editor);
    measure();
    return () => observer.disconnect();
  }, [selected, element.appearance, font, Tag, device]);

  const emit = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || readOnlyContent) return;
    const value = readWebsiteTextDom(editor);
    if (!value.text && editor.childNodes.length) {
      writeWebsiteTextDom(editor, value);
      restoreWebsiteTextRange(editor, { from: 0, to: 0 });
    }
    if (value.text.length > maximum) {
      value.text = value.text.slice(0, maximum);
      value.inlineStyles = value.inlineStyles
        ?.filter((span) => span.from < maximum)
        .map((span) => ({ ...span, to: Math.min(maximum, span.to) }));
      writeWebsiteTextDom(editor, value);
      restoreWebsiteTextRange(editor, { from: maximum, to: maximum });
    }
    if (
      value.text !== element.text ||
      JSON.stringify(value.inlineStyles ?? []) !==
        JSON.stringify(element.inlineStyles ?? [])
    )
      onTextChange(element.id, value);
    remember();
  }, [
    readOnlyContent,
    maximum,
    element.id,
    element.text,
    element.inlineStyles,
    onTextChange,
    remember,
  ]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !selected || busy || readOnlyContent) return;
    const beforeInput = (event: InputEvent) => {
      if (
        composing.current ||
        !["insertParagraph", "insertLineBreak"].includes(event.inputType)
      )
        return;
      event.preventDefault();
      if (element.type === "text") {
        insertWebsitePlainText(editor, "\n", maximum);
        emit();
      }
    };
    editor.addEventListener("beforeinput", beforeInput);
    return () => editor.removeEventListener("beforeinput", beforeInput);
  }, [selected, busy, readOnlyContent, element.type, Tag, maximum, emit]);

  const applyStyle = (patch: WebsiteTextPatch) => {
    const range = readOnlyContent
      ? null
      : ((editorRef.current && readWebsiteTextRange(editorRef.current)) ??
        bookmark.current);
    onElementChange(applyWebsiteTextStyle(element, range, patch, device));
  };
  const currentStyle = websiteTextSelectionForDevice(
    element,
    selection,
    base,
    device,
  );
  const close = () => {
    setOpen(false);
    onEditingEnd();
  };

  return (
    <>
      <Tag
        ref={(node) => {
          editorRef.current = node;
        }}
        className={className}
        data-website-text-editor={element.id}
        data-website-text-active={open && selected ? "true" : undefined}
        data-placeholder={
          element.type === "button" ? "Texto del botón" : "Escribí tu texto"
        }
        contentEditable={!busy && !readOnlyContent}
        tabIndex={readOnlyContent ? 0 : undefined}
        suppressContentEditableWarning
        role="textbox"
        aria-label={`${readOnlyContent ? "Editar apariencia" : "Editar texto"}: ${element.label || "Texto"}`}
        aria-multiline={element.type === "text"}
        aria-readonly={busy || readOnlyContent}
        spellCheck
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
          remember();
        }}
        onFocus={() => {
          onSelect(element.id);
          setOpen(true);
        }}
        onBlur={(event) => {
          if (
            !(event.relatedTarget instanceof Element) ||
            !event.relatedTarget.closest(
              `[data-website-text-toolbar="${element.id}"]`,
            )
          )
            close();
        }}
        onInput={() => {
          if (!composing.current) emit();
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
          emit();
        }}
        onPaste={(event) => {
          event.preventDefault();
          if (readOnlyContent || !editorRef.current) return;
          const text = event.clipboardData
            .getData("text/plain")
            .replace(/\r\n?/g, "\n");
          insertWebsitePlainText(
            editorRef.current,
            element.type === "button" ? text.replace(/\n/g, " ") : text,
            maximum,
          );
          emit();
        }}
        onDrop={(event) => {
          event.preventDefault();
          if (readOnlyContent || !editorRef.current) return;
          const text = event.dataTransfer.getData("text/plain");
          if (text) {
            insertWebsitePlainText(
              editorRef.current,
              element.type === "button" ? text.replace(/[\r\n]/g, " ") : text,
              maximum,
            );
            emit();
          }
        }}
        onKeyUp={remember}
        onMouseUp={remember}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || composing.current) return;
          const modifier = event.metaKey || event.ctrlKey;
          if (modifier && event.key.toLowerCase() === "y") {
            event.preventDefault();
            onHistory("redo");
            return;
          }
          if (modifier && event.key.toLowerCase() === "z") {
            event.preventDefault();
            onHistory(event.shiftKey ? "redo" : "undo");
            return;
          }
          if (modifier && ["b", "i"].includes(event.key.toLowerCase())) {
            event.preventDefault();
            applyStyle(
              event.key.toLowerCase() === "b"
                ? {
                    fontWeight:
                      (currentStyle.fontWeight ?? 400) >= 700 ? 400 : 700,
                  }
                : { italic: !currentStyle.italic },
            );
          }
          if (event.key === "Escape") {
            event.preventDefault();
            close();
            editorRef.current?.blur();
          }
          if (event.key === "Enter") {
            event.preventDefault();
            if (element.type === "text" && editorRef.current) {
              insertWebsitePlainText(editorRef.current, "\n", maximum);
              emit();
            }
          }
        }}
      />
      {open && selected && !busy && (
        <WebsiteTextToolbar
          device={device}
          onDeviceChange={onDeviceChange}
          textAlign={
            websiteTypographyForDevice(element.appearance, device).textAlign
          }
          onAlign={(textAlign) =>
            onElementChange({
              ...element,
              appearance: updateWebsiteTypography(element.appearance, device, {
                textAlign,
              }),
            })
          }
          element={element}
          editorRef={editorRef}
          style={currentStyle}
          rangeSelected={Boolean(selection && selection.from !== selection.to)}
          onStyle={applyStyle}
          onChange={onElementChange}
          onClose={close}
        />
      )}
    </>
  );
}
