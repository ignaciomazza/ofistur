import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { Prisma, type WebsiteDomain } from "@prisma/client";
import { z } from "zod";
import type { AuthContext } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  normalizeWebsiteDomain,
  websiteBackofficeHosts,
  websiteDomainUrl,
} from "@/lib/websites/domains";
import { requireWebsitePublisher } from "./auth";
import { WebsiteError } from "./errors";
import { websiteLocalUploadsEnabled } from "./local-media-store";

type TxtLookup = (name: string) => Promise<string[][]>;
const recordName = (hostname: string) => `_ofistur-web.${hostname}`;
const recordValue = (challenge: string) =>
  `ofistur-website-verification=${challenge}`;
const hostnameInput = z.object({ hostname: z.string().max(254) }).strict();

function domainSettings(domain: WebsiteDomain | null) {
  return (
    domain && {
      hostname: domain.hostname,
      status: domain.verified_hostname
        ? ("verified" as const)
        : ("pending" as const),
      lastCheckedAt: domain.last_checked_at?.toISOString() ?? null,
      verifiedAt: domain.verified_at?.toISOString() ?? null,
      publicUrl: domain.verified_hostname
        ? websiteDomainUrl(domain.verified_hostname)
        : null,
      txtName: recordName(domain.hostname),
      txtValue: recordValue(domain.challenge),
    }
  );
}

export type WebsiteDomainSettings = NonNullable<
  ReturnType<typeof domainSettings>
>;

async function agencyWebsite(auth: AuthContext) {
  requireWebsitePublisher(auth);
  return prisma.website.findUnique({
    where: { id_agency: auth.id_agency },
    select: { id_website: true, is_published: true, public_id: true },
  });
}

export async function readWebsiteDomain(auth: AuthContext) {
  const site = await agencyWebsite(auth);
  const domain = site
    ? await prisma.websiteDomain.findUnique({
        where: { website_id: site.id_website },
      })
    : null;
  return {
    domain: domainSettings(domain),
    enabled: websiteBackofficeHosts().size > 0,
    hasWebsite: !!site,
    isPublished: site?.is_published ?? false,
    fallbackUrl: site?.is_published ? `/w/${site.public_id}` : null,
  };
}

export type WebsiteDomainConfiguration = Awaited<
  ReturnType<typeof readWebsiteDomain>
>;

async function requireAgencyWebsite(auth: AuthContext) {
  const site = await agencyWebsite(auth);
  if (!site) throw new WebsiteError(404, "not-found", "Primero creá tu sitio.");
  return site.id_website;
}

function requireDomainRouting() {
  if (!websiteBackofficeHosts().size)
    throw new WebsiteError(
      503,
      "domain-routing-disabled",
      "El operador todavía no habilitó los dominios propios.",
    );
}

const changed = () =>
  new WebsiteError(
    409,
    "domain-changed",
    "La configuración cambió. Recargá y volvé a intentar.",
  );

export async function saveWebsiteDomain(auth: AuthContext, body: unknown) {
  const websiteId = await requireAgencyWebsite(auth);
  requireDomainRouting();
  const input = hostnameInput.parse(body);
  const hostname = normalizeWebsiteDomain(
    input.hostname,
    websiteLocalUploadsEnabled(),
  );
  if (!hostname)
    throw new WebsiteError(
      422,
      "invalid-domain",
      "Ingresá un nombre de dominio válido y disponible para configurar.",
    );
  const challenge = randomBytes(24).toString("hex");
  await prisma.$transaction(async (tx) => {
    const where = { website_id: websiteId };
    await tx.websiteDomain.createMany({
      data: { ...where, hostname, challenge },
      skipDuplicates: true,
    });
    const current = await tx.websiteDomain.findUniqueOrThrow({ where });
    if (current.hostname === hostname) return;
    const update = await tx.websiteDomain.updateMany({
      where: {
        ...where,
        challenge: current.challenge,
        version: current.version,
      },
      data: {
        hostname,
        challenge,
        verified_hostname: null,
        verified_at: null,
        last_checked_at: null,
        version: { increment: 1 },
      },
    });
    if (!update.count) throw changed();
  });
  return readWebsiteDomain(auth);
}

export async function removeWebsiteDomain(auth: AuthContext) {
  const websiteId = await requireAgencyWebsite(auth);
  await prisma.websiteDomain.deleteMany({ where: { website_id: websiteId } });
  return readWebsiteDomain(auth);
}

const lookupDomainTxt: TxtLookup = (name) => {
  const resolver = new Resolver({ timeout: 2000, tries: 2 });
  if (websiteLocalUploadsEnabled()) {
    const port = Number(process.env.OFISTUR_WEBSITES_LOCAL_DNS_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      return Promise.resolve([]);
    resolver.setServers([`127.0.0.1:${port}`]);
  }
  return resolver.resolveTxt(`${name}.`);
};

export async function verifyWebsiteDomain(
  auth: AuthContext,
  lookup: TxtLookup = lookupDomainTxt,
) {
  const websiteId = await requireAgencyWebsite(auth);
  requireDomainRouting();
  const domain = await prisma.websiteDomain.findUnique({
    where: { website_id: websiteId },
  });
  if (!domain)
    throw new WebsiteError(
      404,
      "domain-not-configured",
      "Primero configurá un dominio.",
    );

  let answers: string[][] = [];
  try {
    answers = await lookup(recordName(domain.hostname));
  } catch (error) {
    if (
      !["ENOTFOUND", "ENODATA"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    )
      throw new WebsiteError(
        503,
        "dns-unavailable",
        "No se pudo consultar el DNS. Volvé a intentar en unos minutos.",
      );
  }
  const matches = answers.some(
    (answer) => answer.join("") === recordValue(domain.challenge),
  );
  const checkedAt = new Date();
  try {
    const result = await prisma.websiteDomain.updateMany({
      where: {
        website_id: websiteId,
        challenge: domain.challenge,
        version: domain.version,
      },
      data: {
        verified_hostname: matches ? domain.hostname : null,
        verified_at: matches ? (domain.verified_at ?? checkedAt) : null,
        last_checked_at: checkedAt,
        version: { increment: 1 },
      },
    });
    if (!result.count) throw changed();
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new WebsiteError(
        409,
        "domain-in-use",
        "Este dominio ya está asociado a otro sitio.",
      );
    throw error;
  }
  return readWebsiteDomain(auth);
}
