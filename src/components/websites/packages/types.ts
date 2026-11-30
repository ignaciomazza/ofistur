import type { WebPackageContent } from "@/types/webPackages";
export type PackagePatch = <K extends keyof WebPackageContent>(
  key: K,
  value: WebPackageContent[K],
) => void;
export type PackageContentFields = {
  content: WebPackageContent;
  patch: PackagePatch;
};
export const slugify = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
