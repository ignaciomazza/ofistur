import { NextResponse, type NextRequest } from "next/server";
import {
  WEBSITE_DOMAIN_MEDIA_PATH,
  WEBSITE_DOMAIN_ROUTE,
  WEBSITE_PUBLIC_LAYOUT_HEADER,
  websiteRequestHost,
} from "@/lib/websites/domains";

const WEBSITE_MEDIA = /^\/api\/public\/websites\/[^/]+\/media\/[^/]+$/;
const READ_METHODS = new Set(["GET", "HEAD"]);

function websiteNotFound() {
  return new NextResponse(null, {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  });
}

function isWebsiteOptimizerSource(req: NextRequest) {
  const source = req.nextUrl.searchParams.get("url");
  if (!source) return false;
  try {
    const url = new URL(decodeURIComponent(source), req.url);
    return /^\/(?:api\/(?:public\/)?websites|vista-previa)(?:\/|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

function withoutCaching(response: NextResponse) {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function serveWebsiteHostname(req: NextRequest, hostname: string, headers: Headers) {
  const { pathname } = req.nextUrl;
  if (!READ_METHODS.has(req.method)) return websiteNotFound();

  headers.delete("authorization");
  headers.delete("cookie");
  headers.delete("x-user-id");
  headers.delete("x-user-role");
  headers.delete("x-auth-source");

  if (pathname.startsWith(`${WEBSITE_DOMAIN_MEDIA_PATH}/`) && WEBSITE_MEDIA.test(pathname)) {
    return withoutCaching(NextResponse.next({ request: { headers } }));
  }
  if (/^\/(?:api|_next|\.well-known)(?:\/|$)/i.test(pathname)) {
    return websiteNotFound();
  }

  headers.set(WEBSITE_PUBLIC_LAYOUT_HEADER, hostname);
  const destination = new URL(req.url);
  destination.pathname = `/w/${WEBSITE_DOMAIN_ROUTE}${pathname === "/" ? "" : pathname}`;
  return withoutCaching(NextResponse.rewrite(destination, { request: { headers } }));
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const host = websiteRequestHost(req.headers.get("host"));
  if (host.kind === "invalid") return websiteNotFound();

  const headers = new Headers(req.headers);
  headers.delete(WEBSITE_PUBLIC_LAYOUT_HEADER);
  if (pathname === "/_next/image") {
    return isWebsiteOptimizerSource(req)
      ? websiteNotFound()
      : NextResponse.next({ request: { headers } });
  }
  if (host.kind === "website") {
    return serveWebsiteHostname(req, host.hostname, headers);
  }

  if (/^\/vista-previa(?:\/|$)/.test(pathname)) {
    if (!READ_METHODS.has(req.method)) return websiteNotFound();
    headers.set(WEBSITE_PUBLIC_LAYOUT_HEADER, "1");
    const response = withoutCaching(NextResponse.next({ request: { headers } }));
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Frame-Options", "DENY");
    return response;
  }

  const publishedWebsite = /^\/w\/[^/]+(?:\/|$)/.test(pathname);
  const publishedMedia = WEBSITE_MEDIA.test(pathname);
  if (publishedWebsite || publishedMedia) {
    if (!READ_METHODS.has(req.method)) return websiteNotFound();
    if (publishedWebsite) headers.set(WEBSITE_PUBLIC_LAYOUT_HEADER, "1");
    return withoutCaching(NextResponse.next({ request: { headers } }));
  }

  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/static(?:/|$)|favicon\\.ico$).*)"],
};
