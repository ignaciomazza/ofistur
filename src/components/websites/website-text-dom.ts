// Offset bookmarks follow Cobots Sites site-inline-text-selection.ts. Only plain
// text and validated formatting are retained; external HTML is never persisted.
import type { WebsiteTextStyle, WebsiteTextValue } from "@/types/websites";
import { websiteTextStyleSchema } from "@/lib/websites/document";
import {
  websiteTextSegments,
  websiteTextValue,
  type WebsiteTextRange,
  type WebsiteTextSegment,
} from "@/lib/websites/text";
import {
  websiteTextStyleClass,
  websiteTextStyleProperties,
} from "./WebsiteTextContent";

export function readWebsiteTextDom(editor: HTMLElement): WebsiteTextValue {
  // Browsers leave one BR after deleting the entire editable value. It is a
  // caret placeholder, while authored newlines are real text nodes.
  if (!editor.textContent && editor.querySelectorAll("br").length === 1)
    return { text: "" };
  const segments: WebsiteTextSegment[] = [];
  const walk = (node: Node, inherited: WebsiteTextStyle) => {
    if (node.nodeType === Node.TEXT_NODE) {
      segments.push({ text: node.textContent ?? "", style: inherited });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === "BR") {
      if (node.dataset.websiteCaret) return;
      segments.push({ text: "\n", style: inherited });
      return;
    }
    let style = inherited;
    if (node.dataset.websiteTextStyle) {
      try {
        const parsed = websiteTextStyleSchema.safeParse(
          JSON.parse(node.dataset.websiteTextStyle),
        );
        if (parsed.success) style = { ...inherited, ...parsed.data };
      } catch {
        /* Unrecognized markup contributes text only. */
      }
    }
    node.childNodes.forEach((child) => walk(child, style));
  };
  editor.childNodes.forEach((node) => walk(node, {}));
  return websiteTextValue(segments);
}

export function readWebsiteTextRange(
  editor: HTMLElement,
): WebsiteTextRange | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (
    !editor.contains(range.startContainer) ||
    !editor.contains(range.endContainer)
  )
    return null;
  const offset = (node: Node, at: number) => {
    const prefix = document.createRange();
    prefix.selectNodeContents(editor);
    prefix.setEnd(node, at);
    const fragment = prefix.cloneContents();
    return (
      (fragment.textContent?.length ?? 0) +
      fragment.querySelectorAll("br:not([data-website-caret])").length
    );
  };
  return {
    from: offset(range.startContainer, range.startOffset),
    to: offset(range.endContainer, range.endOffset),
  };
}

export function restoreWebsiteTextRange(
  editor: HTMLElement,
  bookmark: WebsiteTextRange,
) {
  const boundary = (offset: number): { node: Node; offset: number } => {
    const walker = document.createTreeWalker(
      editor,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    );
    let remaining = offset;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (remaining <= (node.textContent?.length ?? 0))
          return { node, offset: remaining };
        remaining -= node.textContent?.length ?? 0;
      } else if (node.nodeName === "BR") {
        if (node instanceof HTMLElement && node.dataset.websiteCaret) continue;
        const index = Array.prototype.indexOf.call(
          node.parentNode!.childNodes,
          node,
        );
        if (remaining <= 1)
          return { node: node.parentNode!, offset: index + remaining };
        remaining--;
      }
    }
    return { node: editor, offset: editor.childNodes.length };
  };
  const start = boundary(bookmark.from);
  const end = boundary(bookmark.to);
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

export function writeWebsiteTextDom(
  editor: HTMLElement,
  value: WebsiteTextValue,
) {
  editor.replaceChildren(
    ...websiteTextSegments(value).map((segment) => {
      const text = document.createTextNode(segment.text);
      if (!Object.keys(segment.style).length) return text;
      const span = document.createElement("span");
      span.className = websiteTextStyleClass;
      span.dataset.websiteTextStyle = JSON.stringify(segment.style);
      for (const [property, value] of Object.entries(
        websiteTextStyleProperties(segment.style),
      )) {
        if (property.startsWith("--"))
          span.style.setProperty(property, String(value));
        else Object.assign(span.style, { [property]: value });
      }
      span.appendChild(text);
      return span;
    }),
  );
  if (value.text.endsWith("\n")) {
    const caret = document.createElement("br");
    caret.dataset.websiteCaret = "true";
    editor.appendChild(caret);
  }
}

export function insertWebsitePlainText(
  editor: HTMLElement,
  text: string,
  maximum: number,
) {
  const bookmark = readWebsiteTextRange(editor) ?? {
    from: readWebsiteTextDom(editor).text.length,
    to: readWebsiteTextDom(editor).text.length,
  };
  const current = readWebsiteTextDom(editor);
  const available = Math.max(
    0,
    maximum - current.text.length + bookmark.to - bookmark.from,
  );
  const incoming = text.slice(0, available);
  editor
    .querySelectorAll("[data-website-caret]")
    .forEach((node) => node.remove());
  restoreWebsiteTextRange(editor, bookmark);
  const range = window.getSelection()?.getRangeAt(0);
  if (!range) return;
  range.deleteContents();
  const node = document.createTextNode(incoming);
  range.insertNode(node);
  range.setStart(node, incoming.length);
  if (incoming.endsWith("\n") && bookmark.to === current.text.length) {
    // A trailing newline needs a visible caret line in contentEditable. The
    // placeholder is excluded from both stored text and selection offsets.
    const caret = document.createElement("br");
    caret.dataset.websiteCaret = "true";
    node.parentNode!.insertBefore(caret, node.nextSibling);
    range.setStartBefore(caret);
  }
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
