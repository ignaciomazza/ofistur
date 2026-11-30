import type { CSSProperties } from "react";
import type {
  WebsiteDevice,
  WebsiteLayout,
  WebsiteLayoutValues,
} from "@/types/websites";

export function websiteLayoutForDevice(
  layout: WebsiteLayout,
  device: WebsiteDevice,
): Required<WebsiteLayoutValues> {
  const { mobile, ...base } = layout;
  // This is a container behavior, never a mobile override.
  delete base.stackOnTablet;
  const desktop = {
    width: null,
    minWidth: null,
    height: null,
    minHeight: null,
    maxHeight: null,
    selfAlign: "stretch" as const,
    marginTop: 0,
    marginBottom: 0,
    ...base,
  };
  // Preserve the existing mobile padding rule for documents without overrides.
  return device === "desktop"
    ? desktop
    : {
        ...desktop,
        padding: Math.min(desktop.padding, 24),
        ...mobile,
      };
}

export function updateWebsiteLayout(
  layout: WebsiteLayout,
  device: WebsiteDevice,
  patch: Partial<WebsiteLayoutValues>,
): WebsiteLayout {
  // Capture the other view before a desktop edit changes any legacy fallback.
  return {
    ...layout,
    ...(device === "desktop" ? patch : {}),
    mobile: {
      ...websiteLayoutForDevice(layout, "mobile"),
      ...(device === "mobile" ? patch : {}),
    },
  };
}

export function websiteLayoutStyle(layout: WebsiteLayout): CSSProperties {
  const variables = (device: WebsiteDevice) => {
    const l = websiteLayoutForDevice(layout, device);
    const selfAlign = l.selfAlign;
    const values = {
      padding: `${l.padding}px`,
      gap: `${l.gap}px`,
      "max-width": l.maxWidth != null ? `${l.maxWidth}px` : "100%",
      width: l.width != null ? `${l.width}px` : "100%",
      "action-width": l.width != null ? "100%" : "auto",
      "min-width": l.minWidth != null ? `${l.minWidth}px` : "0px",
      height: l.height != null ? `${l.height}px` : "auto",
      "min-height": l.minHeight != null ? `${l.minHeight}px` : "0px",
      "max-height": l.maxHeight != null ? `${l.maxHeight}px` : "none",
      overflow: l.height != null || l.maxHeight != null ? "auto" : "visible",
      "image-height": l.height != null ? "100%" : "auto",
      "self-align": selfAlign,
      "margin-start":
        selfAlign === "start" || selfAlign === "stretch" ? "0px" : "auto",
      "margin-end":
        selfAlign === "end" || selfAlign === "stretch" ? "0px" : "auto",
      "margin-top": `${l.marginTop}px`,
      "margin-bottom": `${l.marginBottom}px`,
      display: l.flow === "grid" ? "grid" : "flex",
      direction: l.flow === "row" ? "row" : "column",
      columns: l.columns,
      align:
        l.align === "start"
          ? "flex-start"
          : l.align === "end"
            ? "flex-end"
            : l.align,
    };
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        `--${device === "mobile" ? "mobile-" : ""}${key}`,
        value,
      ]),
    );
  };
  return { ...variables("desktop"), ...variables("mobile") } as CSSProperties;
}
