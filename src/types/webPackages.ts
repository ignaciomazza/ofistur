export type PackageMode = "EXACT" | "MINIMUM" | "ON_REQUEST" | "UNCONFIRMED";
export type WebPackageContent = {
  schemaVersion: 1;
  title: string;
  summary: string;
  description: string;
  destination: string;
  destinationOnRequest: boolean;
  coverAssetId: string | null;
  coverAlt: string;
  galleryAssetIds: string[];
  duration: { mode: PackageMode; days: number | null; nights: number | null };
  schedule: {
    mode: "FIXED" | "SEASON" | "ON_REQUEST" | "UNCONFIRMED";
    departures: { date: string; returnDate: string }[];
    periods: { from: string; to: string }[];
  };
  pricing: {
    mode: "EXACT" | "FROM" | "ON_REQUEST" | "UNCONFIRMED";
    amount: string;
    currency: "ARS" | "USD" | "EUR" | null;
    basis: "PER_PERSON" | "PER_GROUP" | "PER_SERVICE";
    conditions: string;
  };
  services: {
    name: string;
    status: "INCLUDED" | "EXCLUDED" | "ON_REQUEST" | "UNKNOWN";
    detail: string;
  }[];
  scope: string;
  conditions: string;
  itinerary: string;
  contact: { name: string; whatsapp: string };
  featured: boolean;
  order: number;
  demo: boolean;
};
export type WebPackageView = {
  status?: "DRAFT" | "PUBLISHED" | "PAUSED" | "ARCHIVED";
  id: string;
  slug: string;
  content: WebPackageContent;
};
export type WebPackageState = WebPackageView & {
  version: number;
  status: "DRAFT" | "PUBLISHED" | "PAUSED" | "ARCHIVED";
  hasUnpublishedChanges: boolean;
  /** Derived from the published snapshot, independently of pending draft edits. */
  publicationExpired?: boolean;
  issues: string[];
  revisions: {
    id: string;
    number: number;
    createdAt: string;
    isDraft: boolean;
    isPublished: boolean;
  }[];
};
export type WebPackageSiteContext = {
  id: string;
  publicUrl: string;
  isPublished: boolean;
  canPublish: boolean;
  defaultContact: WebPackageContent["contact"];
};
export type WebPackageCatalogItem = {
  id: string;
  slug: string;
  title: string;
  destination: string;
  coverAssetId: string | null;
  demo: boolean;
  price: string;
  status: WebPackageState["status"];
  hasUnpublishedChanges: boolean;
  publicationExpired: boolean;
};
export type WebPackageCatalogPage = {
  items: WebPackageCatalogItem[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
};
export const PACKAGE_FIELDS = [
  "notice",
  "servicesOnRequest",
  "title",
  "summary",
  "description",
  "destination",
  "duration",
  "schedule",
  "price",
  "inclusions",
  "exclusions",
  "conditions",
  "itinerary",
  "scope",
  "cover",
  "gallery1",
  "gallery2",
  "gallery3",
  "detailLink",
  "inquiryLink",
] as const;
export type PackageField = (typeof PACKAGE_FIELDS)[number];
