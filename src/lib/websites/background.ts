import type { CSSProperties } from "react";
import type {
  WebsiteContainerBackground,
  WebsiteDevice,
} from "@/types/websites";

export function websiteBackgroundForDevice(
  background: WebsiteContainerBackground,
  device: WebsiteDevice,
) {
  return device === "mobile" && background.mobile
    ? background.mobile
    : { fit: background.fit, position: background.position };
}

export function updateWebsiteBackground(
  background: WebsiteContainerBackground,
  device: WebsiteDevice,
  patch: Partial<Pick<WebsiteContainerBackground, "fit" | "position">>,
): WebsiteContainerBackground {
  return {
    ...background,
    ...(device === "desktop" ? patch : {}),
    mobile: {
      ...websiteBackgroundForDevice(background, "mobile"),
      ...(device === "mobile" ? patch : {}),
    },
  };
}

export function createWebsiteBackground(
  assetId: string,
): WebsiteContainerBackground {
  return {
    assetId,
    fit: "cover",
    position: { x: 50, y: 50 },
    overlay: { color: "#000000", opacity: 40 },
  };
}

// Both layers belong to the container's background, so content and pointer events
// remain independent of the overlay. Only validated asset IDs form image URLs.
export function websiteBackgroundStyle(
  background: WebsiteContainerBackground | null | undefined,
  mediaBasePath: string,
): CSSProperties {
  if (!background) return {};
  const { color, opacity } = background.overlay;
  const channels = [1, 3, 5].map((index) =>
    parseInt(color.slice(index, index + 2), 16),
  );
  const alpha =
    ((color.length === 9 ? parseInt(color.slice(7, 9), 16) / 255 : 1) *
      opacity) /
    100;
  const tint = `rgba(${channels.join(", ")}, ${alpha})`;
  const mobile = websiteBackgroundForDevice(background, "mobile");
  return {
    backgroundImage: `linear-gradient(${tint}, ${tint}), url("${mediaBasePath}/${encodeURIComponent(background.assetId)}")`,
    "--background-size": `auto, ${background.fit}`,
    "--background-position": `center, ${background.position.x}% ${background.position.y}%`,
    "--mobile-background-size": `auto, ${mobile.fit}`,
    "--mobile-background-position": `center, ${mobile.position.x}% ${mobile.position.y}%`,
    backgroundRepeat: "no-repeat",
  } as CSSProperties;
}
