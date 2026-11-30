import type { CSSProperties } from "react";
import type {
  WebsiteAppearance,
  WebsiteDevice,
  WebsiteElement,
  WebsiteTextMetrics,
  WebsiteTextStyle,
  WebsiteTypography,
} from "@/types/websites";
import {
  clearWebsiteTextOverrides,
  transformWebsiteTextRange,
  websiteTextSegments,
  websiteTextSelectionStyle,
  websiteTextValue,
  type WebsiteTextRange,
} from "./text";

type TextElement = Extract<WebsiteElement, { type: "text" | "button" }>;
export type WebsiteTextPatch = Omit<WebsiteTextStyle, "mobile">;
const metricKeys = ["fontSize", "lineHeight"] as const;

export function websiteTypographyForDevice(
  appearance: WebsiteAppearance,
  device: WebsiteDevice,
): WebsiteTypography {
  return device === "mobile" && appearance.mobile
    ? appearance.mobile
    : {
        fontSize: appearance.fontSize,
        lineHeight: appearance.lineHeight ?? null,
        textAlign: appearance.textAlign,
      };
}

export function updateWebsiteTypography(
  appearance: WebsiteAppearance,
  device: WebsiteDevice,
  patch: Partial<WebsiteTypography>,
): WebsiteAppearance {
  return {
    ...appearance,
    ...(device === "desktop" ? patch : {}),
    mobile: {
      ...websiteTypographyForDevice(appearance, "mobile"),
      ...(device === "mobile" ? patch : {}),
    },
  };
}

function mobileMetrics(style: WebsiteTextStyle): WebsiteTextMetrics {
  return (
    style.mobile ?? {
      fontSize: style.fontSize ?? null,
      lineHeight: style.lineHeight ?? null,
    }
  );
}

export function websiteInlineStyleForDevice(
  style: WebsiteTextStyle,
  device: WebsiteDevice,
): WebsiteTextPatch {
  const { mobile, ...base } = style;
  if (device !== "mobile" || !mobile) return base;
  const shared = { ...base };
  delete shared.fontSize;
  delete shared.lineHeight;
  return {
    ...shared,
    ...(mobile.fontSize !== null ? { fontSize: mobile.fontSize } : {}),
    ...(mobile.lineHeight !== null ? { lineHeight: mobile.lineHeight } : {}),
  };
}

export function websiteTextSelectionForDevice(
  element: TextElement,
  range: WebsiteTextRange | null,
  base: WebsiteTextStyle,
  device: WebsiteDevice,
) {
  return websiteTextSelectionStyle(
    {
      text: element.text,
      inlineStyles: element.inlineStyles?.map((span) => ({
        ...span,
        style: websiteInlineStyleForDevice(span.style, device),
      })),
    },
    range,
    base,
  );
}

function updateInline(
  style: WebsiteTextStyle,
  device: WebsiteDevice,
  patch: WebsiteTextPatch,
  clear = false,
): WebsiteTextStyle {
  const keys = metricKeys.filter((key) => key in patch);
  const next = { ...style, ...(!clear ? patch : {}) };
  if (!keys.length) return next;
  next.mobile = { ...mobileMetrics(style) };
  for (const key of keys) {
    if (device === "desktop") {
      if (clear) delete next[key];
      else next[key] = patch[key];
    } else {
      // A null inline metric inherits the current mobile block, never desktop.
      next.mobile[key] = clear ? null : (patch[key] ?? null);
      if (style[key] === undefined) delete next[key];
      else next[key] = style[key];
    }
  }
  return next;
}

export function applyWebsiteTextStyle(
  element: TextElement,
  range: WebsiteTextRange | null,
  patch: WebsiteTextPatch,
  device: WebsiteDevice,
): TextElement {
  if (range && range.from !== range.to) {
    const value = transformWebsiteTextRange(element, range, (style) =>
      updateInline(style, device, patch),
    );
    return { ...element, ...value, inlineStyles: value.inlineStyles };
  }
  const { fontSize, lineHeight, ...shared } = patch;
  const responsive = {
    ...("fontSize" in patch ? { fontSize } : {}),
    ...("lineHeight" in patch ? { lineHeight } : {}),
  };
  const cleared = clearWebsiteTextOverrides(element, shared);
  const value = websiteTextValue(
    websiteTextSegments(cleared).map((segment) => ({
      ...segment,
      style: updateInline(segment.style, device, responsive, true),
    })),
  );
  const appearance = { ...element.appearance, ...shared };
  return {
    ...element,
    ...value,
    inlineStyles: value.inlineStyles,
    appearance: Object.keys(responsive).length
      ? updateWebsiteTypography(appearance, device, responsive)
      : appearance,
  };
}

export function websiteTypographyStyle(
  appearance: WebsiteAppearance,
): CSSProperties {
  const mobile = websiteTypographyForDevice(appearance, "mobile");
  return {
    "--desktop-font-size":
      appearance.fontSize == null ? "initial" : `${appearance.fontSize}px`,
    "--mobile-font-size":
      mobile.fontSize == null ? "initial" : `${mobile.fontSize}px`,
    "--desktop-line-height": appearance.lineHeight ?? "initial",
    "--mobile-line-height": mobile.lineHeight ?? "initial",
    "--desktop-text-align": appearance.textAlign,
    "--mobile-text-align": mobile.textAlign,
  } as CSSProperties;
}
