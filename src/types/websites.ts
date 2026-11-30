import type { PackageField, WebPackageView } from "./webPackages";
export type WebsiteElementType = "container" | "text" | "image" | "button";

export type WebsiteDevice = "desktop" | "mobile";

export type WebsiteLayoutValues = {
  flow: "column" | "row" | "grid";
  columns: number;
  gap: number;
  padding: number;
  maxWidth: number | null;
  align: "start" | "center" | "end" | "stretch";
  width?: number | null;
  minWidth?: number | null;
  height?: number | null;
  minHeight?: number | null;
  maxHeight?: number | null;
  selfAlign?: "start" | "center" | "end" | "stretch";
  marginTop?: number;
  marginBottom?: number;
};

export type WebsiteLayout = WebsiteLayoutValues & {
  stackOnTablet?: boolean;
  mobile: Pick<WebsiteLayoutValues, "flow" | "columns"> &
    Partial<Omit<WebsiteLayoutValues, "flow" | "columns">>;
};

export type WebsiteTextMetrics = {
  fontSize: number | null;
  lineHeight: number | null;
};
export type WebsiteTypography = WebsiteTextMetrics & {
  textAlign: "left" | "center" | "right";
};

export type WebsiteAppearance = {
  background: string | null;
  color: string | null;
  radius: number;
  border?: { color: string; width: number };
  fontSize: number | null;
  textAlign: "left" | "center" | "right";
  fontFamily?: "sans" | "serif" | null;
  fontWeight?: number | null;
  italic?: boolean;
  lineHeight?: number | null;
  mobile?: WebsiteTypography;
};

export type WebsiteTextStyle = {
  fontFamily?: "sans" | "serif";
  fontWeight?: number;
  italic?: boolean;
  color?: string;
  fontSize?: number;
  lineHeight?: number;
  mobile?: WebsiteTextMetrics;
};
export type WebsiteTextSpan = {
  from: number;
  to: number;
  style: WebsiteTextStyle;
};
export type WebsiteTextValue = {
  text: string;
  inlineStyles?: WebsiteTextSpan[];
};

export type WebsiteContainerBackground = {
  assetId: string;
  fit: "cover" | "contain";
  position: { x: number; y: number };
  mobile?: { fit: "cover" | "contain"; position: { x: number; y: number } };
  overlay: { color: string; opacity: number };
};

type ElementBase = {
  packageField?: PackageField;
  id: string;
  label: string;
  anchor: string | null;
  layout: WebsiteLayout;
  appearance: WebsiteAppearance;
  visibility?: { desktop: boolean; mobile: boolean };
};

export type WebsiteElement = ElementBase &
  (
    | {
        type: "container";
        children: WebsiteElement[];
        mobileMenu?: boolean;
        packageCollection?: {
          featuredOnly: boolean;
          limit: number;
          excludeCurrent?: boolean;
        };
        backgroundImage?: WebsiteContainerBackground | null;
      }
    | ({ type: "text"; tag: "h1" | "h2" | "h3" | "p" } & WebsiteTextValue)
    | {
        type: "image";
        assetId: string | null;
        alt: string;
        href?: string;
        fit?: "cover" | "contain";
        aspectRatio?: "16:9" | "4:3" | "1:1" | "3:4" | null;
      }
    | ({
        type: "button";
        href: string;
        variant?: "solid" | "outline" | "text";
      } & WebsiteTextValue)
  );

export type WebsitePage = {
  packageTemplate?: boolean;
  id: string;
  title: string;
  path: string;
  elements: WebsiteElement[];
};

export type WebsiteRegion = "page" | "header" | "footer";

export type WebsiteDocument = {
  schemaVersion: 1;
  name: string;
  stickyHeader?: boolean;
  theme: {
    background: string;
    color: string;
    accent: string;
    font: "sans" | "serif";
  };
  pages: WebsitePage[];
  shared?: { header: WebsiteElement[]; footer: WebsiteElement[] };
};

export type WebsiteRevisionSummary = {
  id: string;
  number: number;
  createdAt: string;
  isDraft: boolean;
  isPublished: boolean;
};

export type WebsiteState = {
  packages?: WebPackageView[];
  id: string;
  version: number;
  isPublished: boolean;
  publicUrl: string;
  document: WebsiteDocument;
  revisions: WebsiteRevisionSummary[];
  canEdit: boolean;
  canPublish: boolean;
};

export type WebsiteMedia = {
  id: string;
  name: string;
  previewUrl: string;
  source?: "LIBRARY" | "LOCAL_UPLOAD";
  libraryKey?: string;
  sizeBytes?: number;
  mimeType?: string;
};

export type WebsiteElementCommand =
  | {
      type: "element.add";
      pageId: string;
      parentId: string | null;
      index?: number;
      element: WebsiteElement;
    }
  | { type: "element.update"; pageId: string; element: WebsiteElement }
  | ({
      type: "text.update";
      pageId: string;
      elementId: string;
    } & WebsiteTextValue)
  | { type: "element.remove"; pageId: string; elementId: string }
  | {
      type: "element.duplicate";
      pageId: string;
      elementId: string;
      newIds: Record<string, string>;
    }
  | {
      type: "element.move";
      pageId: string;
      elementId: string;
      parentId: string | null;
      index: number;
    };

export type WebsiteCommand =
  | (WebsiteElementCommand & { region?: WebsiteRegion })
  | {
      type: "shared.promote";
      pageId: string;
      elementId: string;
      region: "header" | "footer";
    }
  | { type: "page.add"; page: WebsitePage }
  | { type: "page.update"; pageId: string; title: string; path: string }
  | { type: "page.remove"; pageId: string }
  | {
      type: "document.settings";
      name: string;
      theme: WebsiteDocument["theme"];
      stickyHeader?: boolean;
    };
