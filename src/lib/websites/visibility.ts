import type { CSSProperties } from "react";
import type { WebsiteDevice, WebsiteElement } from "@/types/websites";

export function websiteElementVisible(
  element: WebsiteElement,
  device: WebsiteDevice,
): boolean {
  return element.visibility?.[device] ?? true;
}

export function updateWebsiteVisibility(
  element: WebsiteElement,
  device: WebsiteDevice,
  visible: boolean,
): WebsiteElement {
  return {
    ...element,
    visibility: {
      desktop: true,
      mobile: true,
      ...element.visibility,
      [device]: visible,
    },
  };
}

export function websiteVisibilityStyle(element: WebsiteElement): CSSProperties {
  return {
    "--desktop-node-display": !websiteElementVisible(element, "desktop")
      ? "none"
      : element.type === "container"
        ? "var(--display)"
        : "block",
    "--mobile-node-display": !websiteElementVisible(element, "mobile")
      ? "none"
      : element.type === "container"
        ? "var(--mobile-display)"
        : "block",
  } as CSSProperties;
}

export function websiteHiddenAncestor(
  elements: WebsiteElement[],
  id: string,
  device: WebsiteDevice,
): WebsiteElement | null {
  const find = (
    items: WebsiteElement[],
    hidden: WebsiteElement | null,
  ): WebsiteElement | null | undefined => {
    for (const item of items) {
      if (item.id === id) return hidden;
      if (item.type === "container") {
        const result = find(
          item.children,
          hidden ?? (!websiteElementVisible(item, device) ? item : null),
        );
        if (result !== undefined) return result;
      }
    }
    return undefined;
  };
  return find(elements, null) ?? null;
}

export function visitVisibleWebsiteElements(
  elements: WebsiteElement[],
  device: WebsiteDevice,
  visit: (element: WebsiteElement) => void,
) {
  for (const element of elements) {
    if (!websiteElementVisible(element, device)) continue;
    visit(element);
    if (element.type === "container")
      visitVisibleWebsiteElements(element.children, device, visit);
  }
}
