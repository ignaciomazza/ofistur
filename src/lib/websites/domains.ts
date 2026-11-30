export const WEBSITE_DOMAIN_ROUTE = "domain";
export const WEBSITE_PUBLIC_LAYOUT_HEADER = "x-ofistur-published-website";
export const WEBSITE_DOMAIN_MEDIA_PATH = `/api/public/websites/${WEBSITE_DOMAIN_ROUTE}/media`;

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function normalizedHost(value: string | null | undefined) {
  const host = value
    ?.trim()
    .toLowerCase()
    .replace(/:\d{1,5}$/, "")
    .replace(/\.$/, "");
  if (
    !host ||
    host.length > 253 ||
    !host.split(".").every((part) => label.test(part))
  )
    return null;
  return host;
}

export function websiteBackofficeHosts(
  env = process.env.WEBSITES_BACKOFFICE_HOSTS,
) {
  return new Set((env ?? "").split(",").map(normalizedHost).filter(Boolean));
}

export function websiteRequestHost(value: string | null | undefined) {
  const backoffice = websiteBackofficeHosts();
  if (!backoffice.size) return { kind: "backoffice" } as const;
  const hostname = normalizedHost(value);
  if (!hostname) return { kind: "invalid" } as const;
  return backoffice.has(hostname)
    ? ({ kind: "backoffice" } as const)
    : ({ kind: "website", hostname } as const);
}

export function normalizeWebsiteDomain(value: string, local: boolean) {
  const input = value.trim().toLowerCase().replace(/\.$/, "");
  // Reserve space for the verification label in the DNS name.
  if (input.length > 240 || !/\.[a-z][a-z0-9-]+$/.test(input)) return null;
  if (!input.split(".").every((part) => label.test(part))) return null;
  const testDomain = input.endsWith(".test");
  if (
    local !== testDomain ||
    /\.(?:local|localhost|invalid|example)$/.test(input)
  )
    return null;
  return websiteBackofficeHosts().has(input) ? null : input;
}

export function websiteDomainUrl(hostname: string) {
  const localPort = process.env.OFISTUR_WEBSITES_DOMAIN_LOCAL_PORT;
  return localPort && hostname.endsWith(".test")
    ? `http://${hostname}:${localPort}`
    : `https://${hostname}`;
}
