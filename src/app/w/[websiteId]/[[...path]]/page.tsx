import { headers } from "next/headers";
import { resolvePackagePage } from "@/lib/web-packages/bindings";
import { notFound } from "next/navigation";
import { WebsiteRenderer } from "@/components/websites/WebsiteRenderer";
import { readPublicWebsiteForRequest } from "./public-data";
import {
  WEBSITE_DOMAIN_MEDIA_PATH,
  WEBSITE_PUBLIC_LAYOUT_HEADER,
  websiteDomainUrl,
} from "@/lib/websites/domains";

export const dynamic = "force-dynamic";
export const revalidate = 0;
type Props = { params: Promise<{ websiteId: string; path?: string[] }> };

export async function generateMetadata({ params }: Props) {
  const { websiteId, path } = await params;
  const site = await readPublicWebsiteForRequest(
    websiteId,
    (await headers()).get(WEBSITE_PUBLIC_LAYOUT_HEADER),
  );
  const resolved = site
    ? resolvePackagePage(
        site.document,
        path?.length ? `/${path.join("/")}` : "/",
        site.packages,
      )
    : null;
  const page = resolved?.page;
  const canonical =
    site?.hostname && page ? websiteDomainUrl(site.hostname) : null;
  const indexable =
    process.env.OFISTUR_WEBSITES_LOCAL_BUILD !== "1" &&
    (canonical?.startsWith("https://") ?? false);
  return {
    title:
      site && page
        ? `${resolved?.package?.content.title ?? page.title} · ${site.document.name}`
        : "Sitio no disponible",
    robots: { index: indexable, follow: indexable },
    ...(indexable
      ? {
          alternates: {
            canonical: `${canonical}${path?.length ? `/${path.join("/")}` : "/"}`,
          },
        }
      : {}),
  };
}

export default async function PublicWebsitePage({ params }: Props) {
  const { websiteId, path } = await params;
  const requestHeaders = await headers();
  const host = requestHeaders.get("host") || "localhost:3108";
  const site = await readPublicWebsiteForRequest(
    websiteId,
    requestHeaders.get(WEBSITE_PUBLIC_LAYOUT_HEADER),
  );
  const pagePath = path?.length ? `/${path.join("/")}` : "/";
  if (!site || !resolvePackagePage(site.document, pagePath, site.packages))
    notFound();
  const basePath = site.hostname ? "" : `/w/${site.id}`;
  const origin = site.hostname
    ? websiteDomainUrl(site.hostname)
    : `${/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https"}://${host}`;
  return (
    <div>
      <WebsiteRenderer
        landmarks
        packages={site.packages}
        canonicalBaseUrl={`${origin}${basePath}`}
        document={site.document}
        path={pagePath}
        basePath={basePath}
        mediaBasePath={
          site.hostname
            ? WEBSITE_DOMAIN_MEDIA_PATH
            : `/api/public/websites/${site.id}/media`
        }
      />
    </div>
  );
}
