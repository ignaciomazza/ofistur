import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import { resolvePackagePage } from "@/lib/web-packages/bindings";
import {
  previewCookie,
  readSharedPreview,
} from "@/services/websites/preview-links";

export default async function SharedPreviewPage({
  params,
}: {
  params: Promise<{ id: string; path?: string[] }>;
}) {
  const { id, path } = await params;
  const key = (await cookies()).get(previewCookie)?.value;
  const site = await readSharedPreview(id, key);
  const pagePath = path?.length ? `/${path.join("/")}` : "/";
  if (!site || !resolvePackagePage(site.document, pagePath, site.packages))
    notFound();
  const basePath = `/vista-previa/${id}`;
  return (
    <WebsiteRenderer
      landmarks
      document={site.document}
      packages={site.packages}
      includeDraftPackages
      path={pagePath}
      basePath={basePath}
      mediaBasePath={`${basePath}/media`}
    />
  );
}
