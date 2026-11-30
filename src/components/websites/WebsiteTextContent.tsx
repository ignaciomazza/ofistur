import React, { type CSSProperties } from "react";
import type { WebsiteTextStyle, WebsiteTextValue } from "@/types/websites";
import { websiteTextSegments } from "@/lib/websites/text";
import { websiteInlineStyleForDevice } from "@/lib/websites/text-responsive";
import styles from "./WebsiteRenderer.module.css";

export const websiteTextStyleClass = styles.inlineStyle;

export function websiteTextStyleProperties(
  style: WebsiteTextStyle,
): CSSProperties {
  const mobile = websiteInlineStyleForDevice(style, "mobile");
  const properties: CSSProperties = {
    fontFamily:
      style.fontFamily === "serif"
        ? "Georgia, serif"
        : style.fontFamily === "sans"
          ? "var(--font-poppins), sans-serif"
          : undefined,
    fontWeight: style.fontWeight,
    fontStyle:
      style.italic === undefined
        ? undefined
        : style.italic
          ? "italic"
          : "normal",
    color: style.color,
    ...(style.fontSize !== undefined || style.mobile
      ? {
          "--inline-font-size":
            style.fontSize === undefined ? "initial" : `${style.fontSize}px`,
          "--mobile-inline-font-size":
            mobile.fontSize === undefined ? "initial" : `${mobile.fontSize}px`,
        }
      : {}),
    ...(style.lineHeight !== undefined || style.mobile
      ? {
          "--inline-line-height": style.lineHeight ?? "initial",
          "--mobile-inline-line-height": mobile.lineHeight ?? "initial",
        }
      : {}),
  };
  // Assigning undefined to CSSStyleDeclaration.fontFamily creates a literal
  // font named "undefined". Keep the same inheritance in React and editable DOM.
  return Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  ) as CSSProperties;
}

export function WebsiteTextContent({ value }: { value: WebsiteTextValue }) {
  return (
    <>
      {websiteTextSegments(value).map((segment, index) =>
        Object.keys(segment.style).length ? (
          <span
            key={index}
            className={websiteTextStyleClass}
            style={websiteTextStyleProperties(segment.style)}
          >
            {segment.text}
          </span>
        ) : (
          <React.Fragment key={index}>{segment.text}</React.Fragment>
        ),
      )}
    </>
  );
}
