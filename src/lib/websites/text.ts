import type {
  WebsiteTextSpan,
  WebsiteTextStyle,
  WebsiteTextValue,
} from "@/types/websites";

export type WebsiteTextSegment = { text: string; style: WebsiteTextStyle };
export type WebsiteTextRange = { from: number; to: number };
const keys = [
  "fontFamily",
  "fontWeight",
  "italic",
  "color",
  "fontSize",
  "lineHeight",
] as const;

function compactStyle(style: WebsiteTextStyle): WebsiteTextStyle {
  const result: WebsiteTextStyle = Object.fromEntries(
    keys
      .filter((key) => style[key] !== undefined)
      .map((key) => [key, style[key]]),
  );
  if (
    style.mobile &&
    (style.fontSize !== undefined ||
      style.lineHeight !== undefined ||
      style.mobile.fontSize !== null ||
      style.mobile.lineHeight !== null)
  )
    result.mobile = {
      fontSize: style.mobile.fontSize,
      lineHeight: style.mobile.lineHeight,
    };
  return result;
}

export function websiteTextSegments(
  value: WebsiteTextValue,
): WebsiteTextSegment[] {
  const segments: WebsiteTextSegment[] = [];
  let cursor = 0;
  for (const span of value.inlineStyles ?? []) {
    if (span.from > cursor)
      segments.push({ text: value.text.slice(cursor, span.from), style: {} });
    segments.push({
      text: value.text.slice(span.from, span.to),
      style: span.style,
    });
    cursor = span.to;
  }
  if (cursor < value.text.length)
    segments.push({ text: value.text.slice(cursor), style: {} });
  return segments;
}

export function websiteTextValue(
  segments: WebsiteTextSegment[],
): WebsiteTextValue {
  let text = "";
  const inlineStyles: WebsiteTextSpan[] = [];
  for (const segment of segments) {
    if (!segment.text) continue;
    const from = text.length;
    text += segment.text;
    const style = compactStyle(segment.style);
    if (!Object.keys(style).length) continue;
    const last = inlineStyles.at(-1);
    if (
      last?.to === from &&
      JSON.stringify(last.style) === JSON.stringify(style)
    )
      last.to = text.length;
    else inlineStyles.push({ from, to: text.length, style });
  }
  return { text, ...(inlineStyles.length ? { inlineStyles } : {}) };
}

export function formatWebsiteText(
  value: WebsiteTextValue,
  range: WebsiteTextRange,
  patch: WebsiteTextStyle,
): WebsiteTextValue {
  return transformWebsiteTextRange(value, range, (style) => ({
    ...style,
    ...patch,
  }));
}

export function transformWebsiteTextRange(
  value: WebsiteTextValue,
  range: WebsiteTextRange,
  transform: (style: WebsiteTextStyle) => WebsiteTextStyle,
): WebsiteTextValue {
  const segments: WebsiteTextSegment[] = [];
  let offset = 0;
  for (const segment of websiteTextSegments(value)) {
    const end = offset + segment.text.length;
    const from = Math.max(offset, range.from);
    const to = Math.min(end, range.to);
    if (from >= to) segments.push(segment);
    else {
      segments.push({
        text: segment.text.slice(0, from - offset),
        style: segment.style,
      });
      segments.push({
        text: segment.text.slice(from - offset, to - offset),
        style: transform(segment.style),
      });
      segments.push({
        text: segment.text.slice(to - offset),
        style: segment.style,
      });
    }
    offset = end;
  }
  return websiteTextValue(segments);
}

export function clearWebsiteTextOverrides(
  value: WebsiteTextValue,
  patch: WebsiteTextStyle,
): WebsiteTextValue {
  return websiteTextValue(
    websiteTextSegments(value).map((segment) => ({
      ...segment,
      style: Object.fromEntries(
        Object.entries(segment.style).filter(([key]) => !(key in patch)),
      ),
    })),
  );
}

export function websiteTextSelectionStyle(
  value: WebsiteTextValue,
  range: WebsiteTextRange | null,
  base: WebsiteTextStyle,
): WebsiteTextStyle {
  if (!range || range.from === range.to) return base;
  let offset = 0;
  const styles: WebsiteTextStyle[] = [];
  for (const segment of websiteTextSegments(value)) {
    const end = offset + segment.text.length;
    if (end > range.from && offset < range.to)
      styles.push({ ...base, ...segment.style });
    offset = end;
  }
  const first = styles[0] ?? base;
  return Object.fromEntries(
    keys
      .filter((key) => styles.every((style) => style[key] === first[key]))
      .map((key) => [key, first[key]]),
  );
}
