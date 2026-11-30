import type { WebsiteRegion } from "@/types/websites";
export type WebsiteMediaTarget = {
  pageId: string;
  region: WebsiteRegion;
} & (
  | { kind: "insert"; parentId: string | null }
  | { kind: "replace"; elementId: string }
  | { kind: "background"; elementId: string }
);
