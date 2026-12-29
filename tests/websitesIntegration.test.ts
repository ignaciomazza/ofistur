import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import { SignJWT } from "jose";

// Opt-in only: use an isolated test DB or the explicitly guarded local lab.
// Every test owns its temporary agencies; existing lab agencies are never changed.
const testUrl = vi.hoisted(() => {
  const auditUrl = process.env.WEBSITES_AUDIT_DATABASE_URL;
  const url = auditUrl ?? process.env.WEBSITES_TEST_DATABASE_URL;
  if (url) {
    const parsed = new URL(url);
    if (
      !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
      (auditUrl
        ? parsed.hostname !== "127.0.0.1" ||
          parsed.port !== "5432" ||
          parsed.pathname !== "/ofistur_websites_local"
        : !parsed.pathname.startsWith("/ofistur_websites_test_"))
    )
      throw new Error(
        "Website integration tests require an isolated local test database.",
      );
    process.env.DATABASE_URL = url;
    process.env.PRISMA_USE_DIRECT_IN_DEV = "false";
  }
  process.env.JWT_SECRET ??= "website-integration-tests-only";
  return url;
});

import prisma from "@/lib/prisma";
import type { AuthContext } from "@/lib/auth";
import {
  createWebsite,
  mutateWebsite,
  readPublishedWebsite,
  readWebsite,
} from "@/services/websites/service";
import {
  readPrivateMedia,
  readPublicMedia,
  registerWebsiteLibraryImage,
} from "@/services/websites/media";
import { createWebsiteElement } from "@/lib/websites/elements";
import handler from "@/pages/api/websites";
import shareHandler from "@/pages/api/websites/preview-link";
import openHandler from "@/pages/api/public/websites/preview";
import {
  openPreviewLink,
  readSharedPreview,
  sharedPreviewAsset,
} from "@/services/websites/preview-links";
import {
  listPackages,
  mutatePackage,
  readPackage,
} from "@/services/web-packages/service";
import {
  listPackageCatalog,
  readPackageSiteContext,
} from "@/services/web-packages/catalog";
import packageCatalogHandler from "@/pages/api/websites/packages/catalog";
import packageContextHandler from "@/pages/api/websites/packages/context";
import packageDetailHandler from "@/pages/api/websites/packages/[id]";
import packageMutationHandler from "@/pages/api/websites/packages";
import { seedPackageCatalog } from "./fixtures/packageCatalog";
import { createPackageContent } from "@/lib/web-packages/content";
import { packageDesign } from "@/lib/web-packages/templates";
import domainHandler from "@/pages/api/websites/domain";
import mediaHandler from "@/pages/api/websites/media";
import mediaUploadHandler from "@/pages/api/websites/media/upload";
import privateMediaHandler from "@/pages/api/websites/media/[assetId]";
import publicMediaHandler from "@/pages/api/public/websites/[websiteId]/media/[assetId]";
import {
  readWebsiteDomain,
  saveWebsiteDomain,
  verifyWebsiteDomain,
} from "@/services/websites/domains";

describe.skipIf(!testUrl)("website persistence and API with PostgreSQL", () => {
  let manager: AuthContext;
  let other: AuthContext;
  let administrator: AuthContext;
  let seller: AuthContext;
  const agencyIds: number[] = [];

  const tokenFor = (auth: AuthContext) =>
    new SignJWT(auth)
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("10m")
      .sign(new TextEncoder().encode(process.env.JWT_SECRET));

  async function call(
    method: string,
    body?: unknown,
    auth?: AuthContext,
    origin?: string,
    endpoint = handler,
    query: NextApiRequest["query"] = {},
  ) {
    let status = 200;
    let data: Record<string, unknown> = {};
    const headers: Record<string, unknown> = {};
    const res = {
      status(code: number) {
        status = code;
        return this;
      },
      json(value: Record<string, unknown>) {
        data = value;
        return this;
      },
      end() {
        return this;
      },
      redirect(code: number, destination: string) {
        status = code;
        headers.Location = destination;
        return this;
      },
      setHeader(key: string, value: unknown) {
        headers[key] = value;
        return this;
      },
    };
    const request = {
      method,
      query,
      body,
      cookies: {},
      headers: {
        host: "localhost:3108",
        ...(origin ? { origin } : {}),
        ...(auth ? { authorization: `Bearer ${await tokenFor(auth)}` } : {}),
      },
    };
    await endpoint(
      request as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return { status, data, headers };
  }

  beforeAll(async () => {
    for (const name of ["Mupu de prueba", "Otra agencia de prueba"]) {
      const agency = await prisma.agency.create({
        data: {
          name,
          legal_name: name,
          tax_id: `websites-test-${crypto.randomUUID()}`,
        },
      });
      agencyIds.push(agency.id_agency);
    }
    const createUser = async (
      agencyId: number,
      role: string,
      number: number,
    ) => {
      const user = await prisma.user.create({
        data: {
          id_agency: agencyId,
          role,
          email: `website-${crypto.randomUUID()}@example.invalid`,
          first_name: "Prueba",
          last_name: role,
          password: "disabled-test-login",
          agency_user_id: number,
        },
      });
      return { id_user: user.id_user, id_agency: agencyId, role };
    };
    manager = await createUser(agencyIds[0], "gerente", 1);
    administrator = await createUser(agencyIds[0], "administrativo", 2);
    seller = await createUser(agencyIds[0], "vendedor", 3);
    other = await createUser(agencyIds[1], "gerente", 1);
  });

  beforeEach(async () => {
    await prisma.website.deleteMany({
      where: { id_agency: { in: agencyIds } },
    });
    await prisma.user.update({
      where: { id_user: manager.id_user },
      data: { role: "gerente" },
    });
  });

  afterAll(async () => {
    await prisma.agency.deleteMany({ where: { id_agency: { in: agencyIds } } });
    await prisma.$disconnect();
  });

  async function packageWorkspace(auth = manager) {
    const initial = (await createWebsite(auth))!;
    const asset = await registerWebsiteLibraryImage(auth, {
      libraryKey: "patagonia",
    });
    const document = structuredClone(initial.document);
    const design = packageDesign(document);
    document.pages.push(design.page);
    document.pages[0].elements.push(design.catalog);
    const saved = (await mutateWebsite(auth, {
      action: "save",
      expectedVersion: initial.version,
      document,
    }))!;
    const site = (await mutateWebsite(auth, {
      action: "publish",
      expectedVersion: saved.version,
    }))!;
    const content = createPackageContent();
    Object.assign(content, {
      title: "Propuesta de prueba",
      summary: "Un viaje para comprobar el catálogo y las publicaciones.",
      destination: "Patagonia",
      coverAssetId: asset.id,
      coverAlt: "Un lago",
      scope: "La propuesta se define junto al equipo comercial.",
      contact: { name: "Ventas de prueba", whatsapp: "5491100000000" },
    });
    content.duration.mode =
      content.pricing.mode =
      content.schedule.mode =
        "ON_REQUEST";
    const result = await mutatePackage(auth, {
      action: "create",
      slug: "prueba",
      content,
    });
    return {
      site,
      asset,
      content,
      item: result.packages.find((p) => p.id === result.selectedId)!,
    };
  }

  async function publishWithPilotFixtureMedia(auth: AuthContext) {
    const fixture = await packageWorkspace(auth);
    const draft = structuredClone(fixture.site.document);
    draft.pages[0].elements.push({
      ...createWebsiteElement("image"),
      type: "image",
      assetId: fixture.asset.id,
      alt: "Foto de prueba",
    });
    const saved = (await mutateWebsite(auth, {
      action: "save",
      expectedVersion: fixture.site.version,
      document: draft,
    }))!;
    const site = (await mutateWebsite(auth, {
      action: "publish",
      expectedVersion: saved.version,
    }))!;
    expect(await readPublicMedia(site.id, fixture.asset.id)).toBe(
      "/images/patagonia.jpg",
    );
    return { ...fixture, site };
  }

  it("fails closed in production without a valid single pilot agency for private and already-published sites", async () => {
    const { site, asset } = await publishWithPilotFixtureMedia(manager);
    expect(await readPublishedWebsite(site.id)).not.toBeNull();
    try {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("VERCEL_ENV", "production");
      vi.stubEnv("OFISTUR_WEBSITES_LOCAL_BUILD", "");
      for (const bad of [
        "",
        "0",
        `${manager.id_agency},${other.id_agency}`,
        "Mupu",
      ]) {
        vi.stubEnv("OFISTUR_WEBSITES_PILOT_AGENCY_ID", bad);
        const result = await call("GET", undefined, manager);
        expect(result.status).toBe(403);
        expect(result.data.code).toBe("website-pilot-unavailable");
        expect(result.headers["Cache-Control"]).toContain("no-store");
        expect(await readPublishedWebsite(site.id)).toBeNull();
        expect(await readPublicMedia(site.id, asset.id)).toBeNull();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("isolates editors, packages, domains and previously published media to the configured pilot agency", async () => {
    for (const agencyId of agencyIds) {
      await prisma.agencyBillingConfig.upsert({
        where: { id_agency: agencyId },
        update: { plan_key: "medio" },
        create: {
          id_agency: agencyId,
          agency_billing_config_id: 1,
          plan_key: "medio",
          billing_users: 3,
          currency: "USD",
          start_date: new Date(),
        },
      });
    }
    const pilot = await publishWithPilotFixtureMedia(manager);
    const foreign = await publishWithPilotFixtureMedia(other);
    const origin = "http://localhost:3108";
    const hosts = ["pilot-qa.example.com", "other-qa.example.com"];
    for (const [fixture, hostname] of [
      [pilot, hosts[0]],
      [foreign, hosts[1]],
    ] as const) {
      const siteRow = await prisma.website.findUniqueOrThrow({
        where: { public_id: fixture.site.id },
      });
      await prisma.websiteDomain.create({
        data: {
          website_id: siteRow.id_website,
          hostname,
          verified_hostname: hostname,
          verified_at: new Date(),
          challenge: crypto.randomUUID(),
        },
      });
      expect(await readPublishedWebsite({ hostname })).not.toBeNull();
      expect(await readPublicMedia(fixture.site.id, fixture.asset.id)).toBe(
        "/images/patagonia.jpg",
      );
    }
    try {
      vi.stubEnv("OFISTUR_WEBSITES_PILOT_AGENCY_ID", String(manager.id_agency));
      const adminReads = [
        [handler, {}],
        [domainHandler, {}],
        [mediaHandler, {}],
        [packageMutationHandler, {}],
        [packageCatalogHandler, {}],
        [packageContextHandler, {}],
        [packageDetailHandler, { id: foreign.item.id }],
        [privateMediaHandler, { assetId: foreign.asset.id }],
      ] as const;
      for (const [endpoint, query] of adminReads) {
        const denied = await call(
          "GET",
          undefined,
          other,
          origin,
          endpoint,
          query,
        );
        expect(denied.status, endpoint.name).toBe(403);
        expect(denied.data.code).toBe("website-pilot-unavailable");
        expect(denied.headers["Cache-Control"]).toContain("no-store");
      }
      const adminWrites = [
        ["POST", handler, {}],
        ["PATCH", handler, { action: "publish", expectedVersion: 3 }],
        ["PUT", domainHandler, { hostname: "other-new-qa.example.com" }],
        ["POST", domainHandler, {}],
        ["DELETE", domainHandler, {}],
        ["POST", mediaHandler, { libraryKey: "iguazu" }],
        ["POST", mediaUploadHandler, {}],
        ["POST", packageMutationHandler, { action: "create" }],
      ] as const;
      for (const [method, endpoint, body] of adminWrites) {
        const denied = await call(method, body, other, origin, endpoint);
        expect(denied.status, `${method} ${endpoint.name}`).toBe(403);
        expect(denied.data.code).toBe("website-pilot-unavailable");
      }
      expect((await call("GET", undefined, manager)).status).toBe(200);
      expect((await call("GET", undefined, administrator)).status).toBe(200);
      expect((await call("GET", undefined, seller)).status).toBe(403);
      expect(
        (await call("GET", undefined, manager, origin, domainHandler)).status,
      ).toBe(200);
      expect(
        (
          await call("GET", undefined, manager, origin, packageDetailHandler, {
            id: pilot.item.id,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await call("GET", undefined, manager, origin, packageDetailHandler, {
            id: foreign.item.id,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await call("GET", undefined, manager, origin, privateMediaHandler, {
            assetId: pilot.asset.id,
          })
        ).status,
      ).toBe(307);
      expect(
        (
          await call("GET", undefined, manager, origin, privateMediaHandler, {
            assetId: foreign.asset.id,
          })
        ).status,
      ).toBe(404);

      const siteState = (await readWebsite(manager))!;
      const doc = structuredClone(siteState.document);
      doc.name = "Borrador piloto aislado";
      const saved = await call(
        "PATCH",
        { action: "save", expectedVersion: siteState.version, document: doc },
        administrator,
        origin,
      );
      expect(saved.status).toBe(200);
      expect((await readPublishedWebsite(pilot.site.id))?.document.name).toBe(
        siteState.document.name,
      );
      expect(
        (
          await call(
            "PATCH",
            { action: "publish", expectedVersion: siteState.version + 1 },
            administrator,
            origin,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await call(
            "PATCH",
            { action: "publish", expectedVersion: siteState.version + 1 },
            manager,
            origin,
          )
        ).status,
      ).toBe(200);
      expect(
        (await readPublishedWebsite({ hostname: hosts[0] }))?.document.name,
      ).toBe(doc.name);
      expect(await readPublishedWebsite(foreign.site.id)).toBeNull();
      expect(await readPublishedWebsite({ hostname: hosts[1] })).toBeNull();
      const publicAsset = (siteId: string, assetId: string) =>
        call("GET", undefined, undefined, undefined, publicMediaHandler, {
          websiteId: siteId,
          assetId,
        });
      expect(await publicAsset(pilot.site.id, pilot.asset.id)).toMatchObject({
        status: 307,
        headers: { "Cache-Control": "no-store" },
      });
      expect(
        await publicAsset(foreign.site.id, foreign.asset.id),
      ).toMatchObject({
        status: 404,
        headers: { "Cache-Control": "no-store" },
      });
      expect(await publicAsset(pilot.site.id, foreign.asset.id)).toMatchObject({
        status: 404,
      });
      vi.stubEnv("OFISTUR_WEBSITES_PILOT_AGENCY_ID", String(other.id_agency));
      expect(await readPublishedWebsite({ hostname: hosts[0] })).toBeNull();
      expect(await publicAsset(pilot.site.id, pilot.asset.id)).toMatchObject({
        status: 404,
      });
      expect(await readPublishedWebsite({ hostname: hosts[1] })).not.toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("verifies agency domains using TXT, resolves only public content and releases disconnected hosts", async () => {
    vi.stubEnv("WEBSITES_BACKOFFICE_HOSTS", "localhost,127.0.0.1");
    try {
      const { site, item, content } = await packageWorkspace();
      const hostname =
        process.env.OFISTUR_WEBSITES_ISOLATED_LAB === "1"
          ? "domain-flow.test"
          : "domain-flow.example.com";
      const lookup = { hostname };
      const origin = "http://localhost:3108";

      expect(
        (await call("GET", undefined, undefined, undefined, domainHandler))
          .status,
      ).toBe(401);
      expect(
        (await call("PUT", lookup, administrator, origin, domainHandler))
          .status,
      ).toBe(403);
      expect(
        (
          await call(
            "PUT",
            lookup,
            manager,
            "https://other.test",
            domainHandler,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await call(
            "PUT",
            { hostname: "https://domain-flow.test" },
            manager,
            origin,
            domainHandler,
          )
        ).status,
      ).toBe(422);
      expect(
        (
          await call(
            "PUT",
            { hostname: hostname.toUpperCase() },
            manager,
            origin,
            domainHandler,
          )
        ).status,
      ).toBe(200);
      const { domain } = await readWebsiteDomain(manager);
      expect(domain).toMatchObject({ hostname, status: "pending" });
      expect((await saveWebsiteDomain(manager, lookup)).domain?.txtValue).toBe(
        domain?.txtValue,
      );
      expect(await readPublishedWebsite(lookup)).toBeNull();
      expect((await readWebsiteDomain(other)).domain).toBeNull();

      const missing = async () => {
        throw Object.assign(new Error("missing"), { code: "ENOTFOUND" });
      };
      const unavailable = async () => {
        throw Object.assign(new Error("offline"), { code: "ETIMEOUT" });
      };
      expect((await verifyWebsiteDomain(manager, missing)).domain?.status).toBe(
        "pending",
      );
      expect(
        (await verifyWebsiteDomain(manager, async () => [["different"]])).domain
          ?.status,
      ).toBe("pending");
      const value = domain!.txtValue;
      await verifyWebsiteDomain(manager, async (name) => {
        expect(name).toBe(domain!.txtName);
        return [[value.slice(0, 20), value.slice(20)]];
      });
      await expect(
        verifyWebsiteDomain(manager, unavailable),
      ).rejects.toMatchObject({ code: "dns-unavailable" });
      expect((await readWebsiteDomain(manager)).domain?.status).toBe(
        "verified",
      );

      await createWebsite(other);
      const otherDomain = (await saveWebsiteDomain(other, lookup)).domain!;
      await expect(
        verifyWebsiteDomain(other, async () => [[otherDomain.txtValue]]),
      ).rejects.toMatchObject({ code: "domain-in-use" });
      const foreign = await registerWebsiteLibraryImage(other, {
        libraryKey: "patagonia",
      });
      expect(await readPublicMedia(lookup, foreign.id)).toBeNull();
      expect(await readPublicMedia(lookup, content.coverAssetId!)).toBeNull();
      expect((await readPublishedWebsite(lookup))?.packages).toEqual([]);

      await mutatePackage(manager, {
        action: "publish",
        id: item.id,
        expectedVersion: item.version,
      });
      expect(
        (await readPublishedWebsite(lookup))?.packages[0]?.content.title,
      ).toBe(content.title);
      expect(
        await readPublicMedia(lookup, content.coverAssetId!),
      ).toMatchObject({ mimeType: "image/jpeg" });
      const draft = structuredClone(site.document);
      draft.name = "Nombre privado";
      const saved = (await mutateWebsite(manager, {
        action: "save",
        expectedVersion: site.version,
        document: draft,
      }))!;
      expect((await readPublishedWebsite(lookup))?.document.name).toBe(
        site.document.name,
      );
      await mutateWebsite(manager, {
        action: "unpublish",
        expectedVersion: saved.version,
      });
      expect(await readPublishedWebsite(lookup)).toBeNull();
      expect(await readPublicMedia(lookup, content.coverAssetId!)).toBeNull();
      expect((await readWebsiteDomain(manager)).domain?.status).toBe(
        "verified",
      );

      expect((await verifyWebsiteDomain(manager, missing)).domain?.status).toBe(
        "pending",
      );
      expect(
        (await verifyWebsiteDomain(other, async () => [[otherDomain.txtValue]]))
          .domain?.status,
      ).toBe("verified");
      expect(
        (await call("DELETE", {}, other, origin, domainHandler)).status,
      ).toBe(200);
      expect((await readWebsiteDomain(other)).domain).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("paginates 100 heavy packages globally and returns full details only on demand", async () => {
    const initial = (await createWebsite(manager))!;
    const asset = await registerWebsiteLibraryImage(manager, {
      libraryKey: "patagonia",
    });
    const row = await prisma.website.findUniqueOrThrow({
      where: { public_id: initial.id },
    });
    await seedPackageCatalog(
      prisma,
      row.id_website,
      manager.id_agency,
      manager.id_user,
      asset.id,
    );
    const ids: string[] = [];
    for (let page = 1; page <= 9; page++) {
      const result = await listPackageCatalog(manager, { page });
      expect(result).toMatchObject({
        page,
        pages: 9,
        total: 100,
        pageSize: 12,
      });
      expect(result.items).toHaveLength(page === 9 ? 4 : 12);
      expect(
        result.items.every((p) => !("content" in p) && !("revisions" in p)),
      ).toBe(true);
      ids.push(...result.items.map((p) => p.id));
    }
    expect(new Set(ids).size).toBe(100);
    const first = await listPackageCatalog(manager, {});
    const legacy = await listPackages(manager);
    expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThan(
      Buffer.byteLength(JSON.stringify(legacy)) / 50,
    );
    const byTitle = await listPackageCatalog(manager, { sort: "title" });
    expect(byTitle.items.map((p) => p.id)).toEqual(
      [...legacy]
        .sort((a, b) => a.content.title.localeCompare(b.content.title, "es"))
        .slice(0, 12)
        .map((p) => p.id),
    );
    const search = await listPackageCatalog(manager, {
      search: "iguazu",
      page: 5,
    });
    expect(search).toMatchObject({ page: 1, pages: 1, total: 2 });
    expect(search.items.map((p) => p.title).sort()).toEqual(
      ["Iguazú sorpresa", "África especial"].sort(),
    );
    const pub = await listPackageCatalog(manager, { filter: "PUBLISHED" });
    expect(pub.total).toBe(25);
    expect(pub.items.some((p) => p.publicationExpired)).toBe(true);
    expect((await listPackageCatalog(manager, { page: 10000 })).page).toBe(9);
    expect(
      await listPackageCatalog(manager, { search: "no existe", page: 9 }),
    ).toMatchObject({ items: [], total: 0, page: 1, pages: 1 });

    const draft = (
      await listPackageCatalog(manager, { filter: "DRAFT", page: 3 })
    ).items[0];
    const detail = await readPackage(manager, draft.id);
    expect(detail.content.description.length).toBeGreaterThan(5000);
    expect(detail.revisions).toHaveLength(3);
    const response = await call(
      "POST",
      {
        action: "save",
        id: detail.id,
        expectedVersion: detail.version,
        content: {
          ...detail.content,
          title: "Título guardado desde página tres",
        },
      },
      manager,
      undefined,
      packageMutationHandler,
      { response: "item" },
    );
    expect(response.status).toBe(200);
    expect(response.data).not.toHaveProperty("packages");
    const saved = response.data.package as typeof detail;
    expect(saved.content.title).toBe("Título guardado desde página tres");
    expect(saved.revisions).toHaveLength(4);
    await mutatePackage(
      manager,
      { action: "archive", id: saved.id, expectedVersion: saved.version },
      "item",
    );
    expect(
      await listPackageCatalog(manager, { filter: "DRAFT", page: 3 }),
    ).toMatchObject({ total: 24, page: 2, pages: 2 });
    await expect(
      mutatePackage(
        manager,
        { action: "create", slug: "sobre-el-limite", content: detail.content },
        "item",
      ),
    ).rejects.toMatchObject({ code: "limit", status: 422 });
    expect(
      await prisma.webPackage.count({ where: { website_id: row.id_website } }),
    ).toBe(100);
  });

  it("protects catalog, context and single-package reads across agencies", async () => {
    expect(await readPackageSiteContext(manager)).toBeNull();
    const { site, item } = await packageWorkspace();
    const context = await readPackageSiteContext(manager);
    expect(context).toMatchObject({ id: site.id, canPublish: true });
    expect(context).not.toHaveProperty("packages");
    expect(context).not.toHaveProperty("document");
    expect((await readPackageSiteContext(administrator))?.canPublish).toBe(
      false,
    );
    await expect(listPackageCatalog(seller, {})).rejects.toMatchObject({
      status: 403,
    });
    await expect(readPackageSiteContext(seller)).rejects.toMatchObject({
      status: 403,
    });
    await expect(readPackage(other, item.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(readPackage(seller, item.id)).rejects.toMatchObject({
      status: 403,
    });
    expect(
      (
        await call(
          "GET",
          undefined,
          undefined,
          undefined,
          packageCatalogHandler,
          {},
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await call(
          "GET",
          undefined,
          seller,
          undefined,
          packageContextHandler,
          {},
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          "GET",
          undefined,
          manager,
          undefined,
          packageCatalogHandler,
          { page: "0" },
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await call(
          "GET",
          undefined,
          manager,
          undefined,
          packageCatalogHandler,
          { page: ["1", "2"] },
        )
      ).status,
    ).toBe(422);
    const catalog = await call(
      "GET",
      undefined,
      manager,
      undefined,
      packageCatalogHandler,
      {},
    );
    expect(catalog.status).toBe(200);
    expect(catalog.headers["Cache-Control"]).toBe("no-store");
    expect(
      (
        await call("GET", undefined, other, undefined, packageDetailHandler, {
          id: item.id,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call("GET", undefined, manager, undefined, packageDetailHandler, {
          id: item.id,
        })
      ).data,
    ).toHaveProperty("package.content");
  });

  it("restricts preview links to publishers and keeps drafts out of public routes", async () => {
    const site = (await createWebsite(manager))!;
    const body = { version: site.version };
    for (const [actor, status] of [
      [undefined, 401],
      [administrator, 403],
      [seller, 403],
    ] as const) {
      expect(
        (await call("POST", body, actor, undefined, shareHandler)).status,
      ).toBe(status);
    }
    expect(
      (await call("POST", body, manager, "https://other.example", shareHandler))
        .status,
    ).toBe(403);
    expect(
      (
        await call(
          "POST",
          { version: site.version + 1 },
          manager,
          undefined,
          shareHandler,
        )
      ).status,
    ).toBe(409);
    const created = await call("POST", body, manager, undefined, shareHandler);
    expect(created.status).toBe(201);
    const { id } = created.data.link as { id: string };
    const key = String(created.data.path).split("#")[1];
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      (await call("GET", undefined, manager, undefined, shareHandler)).data,
    ).toEqual({ link: created.data.link });
    expect(
      (await call("POST", body, manager, undefined, shareHandler)).status,
    ).toBe(409);
    expect(
      (await call("GET", undefined, other, undefined, shareHandler)).data.link,
    ).toBeNull();
    await call("DELETE", { id }, other, undefined, shareHandler);
    const opened = await call(
      "POST",
      { key },
      undefined,
      undefined,
      openHandler,
    );
    expect(opened.headers["Set-Cookie"]).toContain(`Path=/vista-previa/${id};`);
    expect(opened.headers["Set-Cookie"]).toContain("HttpOnly");
    expect(opened.headers["Set-Cookie"]).toContain("Expires=");
    expect(opened.data).toEqual({ path: `/vista-previa/${id}` });
    expect(await readSharedPreview(id, key)).toMatchObject({
      document: site.document,
      packages: [],
    });
    expect(await readSharedPreview(id)).toBeNull();
    expect(await readSharedPreview(site.id, key)).toBeNull();
    expect(
      await readSharedPreview(id, key.split("").reverse().join("")),
    ).toBeNull();
    expect(await readPublishedWebsite(site.id)).toBeNull();
    expect((await readWebsite(manager))?.version).toBe(site.version);
    await call("DELETE", { id }, manager, undefined, shareHandler);
    expect(await openPreviewLink(key)).toBeNull();
    expect(await readSharedPreview(id, key)).toBeNull();
  });

  it("returns the exact private fragment only on an explicit publisher copy for this agency", async () => {
    const site = (await createWebsite(manager))!;
    const create = () =>
      call("POST", { version: site.version }, manager, undefined, shareHandler);
    const created = await create();
    const { id } = created.data.link as { id: string };
    const key = String(created.data.path).split("#")[1];
    const body = { action: "copy", id };
    const copy = (actor?: AuthContext, origin?: string) =>
      call("POST", body, actor, origin, shareHandler);
    const stored = await prisma.websitePreviewLink.findUniqueOrThrow({
      where: { id },
    });
    expect(stored.token_encrypted).toBeTruthy();
    expect(JSON.stringify(stored)).not.toContain(key);
    for (const [actor, status] of [
      [undefined, 401],
      [administrator, 403],
      [seller, 403],
      [other, 409],
    ] as const) {
      const denied = await copy(actor);
      expect(denied.status).toBe(status);
      expect(denied.data).not.toHaveProperty("path");
    }
    expect((await copy(manager, "https://other.example")).status).toBe(403);
    expect(
      (
        await call(
          "POST",
          { ...body, version: site.version },
          manager,
          undefined,
          shareHandler,
        )
      ).status,
    ).toBe(422);
    const response = await copy(manager);
    expect(response.status).toBe(200);
    expect(response.headers["Cache-Control"]).toContain("no-store");
    expect(response.data).toEqual({ path: created.data.path });
    expect(
      await prisma.websitePreviewLink.findUnique({ where: { id } }),
    ).toEqual(stored);
    await call(
      "PATCH",
      { id, expiresAt: null },
      manager,
      undefined,
      shareHandler,
    );
    expect((await copy(manager)).data).toEqual(response.data);
    expect(
      (await call("GET", undefined, manager, undefined, shareHandler)).data,
    ).toEqual({ link: { id, expiresAt: null } });
    await call("DELETE", { id }, manager, undefined, shareHandler);
    expect((await copy(manager)).status).toBe(409);
    expect((await create()).data.path).not.toBe(created.data.path);
    expect((await copy(manager)).status).toBe(409);
    expect(await openPreviewLink(key)).toBeNull();
    expect(await readPublishedWebsite(site.id)).toBeNull();
  });

  it("restores a legacy or unreadable copy only by opening the verified original link", async () => {
    const site = (await createWebsite(manager))!;
    const created = await call(
      "POST",
      { version: site.version },
      manager,
      undefined,
      shareHandler,
    );
    const { id } = created.data.link as { id: string };
    const key = String(created.data.path).split("#")[1];
    const copy = () =>
      call("POST", { action: "copy", id }, manager, undefined, shareHandler);
    const read = () =>
      prisma.websitePreviewLink.findUniqueOrThrow({ where: { id } });
    const original = await read();
    for (const encrypted of [null, "invalid"]) {
      await prisma.websitePreviewLink.update({
        where: { id },
        data: { token_encrypted: encrypted },
      });
      expect((await copy()).data).toMatchObject({
        code: "link-copy-unavailable",
      });
      expect(
        await openPreviewLink(key.split("").reverse().join("")),
      ).toBeNull();
      expect((await read()).token_encrypted).toBe(encrypted);
      const opened = await call(
        "POST",
        { key },
        undefined,
        undefined,
        openHandler,
      );
      expect(opened.data).toEqual({ path: `/vista-previa/${id}` });
      const restored = await read();
      expect(restored).toEqual({
        ...original,
        token_encrypted: expect.any(String),
      });
      expect(restored.token_encrypted).not.toContain(key);
      expect((await copy()).data).toEqual({ path: created.data.path });
      expect(await openPreviewLink(key)).toEqual(created.data.link);
      expect(await read()).toEqual(restored);
    }
    await prisma.websitePreviewLink.update({
      where: { id },
      data: { expires_at: new Date(0) },
    });
    expect((await copy()).status).toBe(409);
    expect(await openPreviewLink(key)).toBeNull();
  });

  it("lets only the publisher remove the deadline, keeping the original key revocable", async () => {
    const { site, asset } = await packageWorkspace();
    const issue = () =>
      call("POST", { version: site.version }, manager, undefined, shareHandler);
    const created = await issue();
    const { id, expiresAt } = created.data.link as {
      id: string;
      expiresAt: string;
    };
    const key = String(created.data.path).split("#")[1];
    const permanent = { id, expiresAt: null };
    const patch = (actor?: AuthContext, origin?: string) =>
      call("PATCH", permanent, actor, origin, shareHandler);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    expect((await patch()).status).toBe(401);
    expect((await patch(administrator)).status).toBe(403);
    expect((await patch(seller)).status).toBe(403);
    expect((await patch(manager, "https://other.example")).status).toBe(403);
    expect((await patch(other)).status).toBe(409);
    expect(
      (await call("PATCH", { id }, manager, undefined, shareHandler)).status,
    ).toBe(422);
    expect(await openPreviewLink(key)).toEqual(created.data.link);

    expect((await patch(manager)).data).toEqual({ link: permanent });
    expect((await issue()).status).toBe(409);
    expect(
      (await call("GET", undefined, manager, undefined, shareHandler)).data,
    ).toEqual({ link: permanent });
    expect(
      (await call("DELETE", { id }, administrator, undefined, shareHandler))
        .status,
    ).toBe(403);
    await call("DELETE", { id }, other, undefined, shareHandler);

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.parse(expiresAt) + 365 * 86400000);
      expect(await openPreviewLink(key)).toEqual(permanent);
      const opened = await call(
        "POST",
        { key },
        undefined,
        undefined,
        openHandler,
      );
      expect(opened.data).toEqual({ path: `/vista-previa/${id}` });
      expect(opened.headers["Set-Cookie"]).toContain(
        `Path=/vista-previa/${id}; HttpOnly; SameSite=Lax`,
      );
      expect(opened.headers["Set-Cookie"]).not.toMatch(/Expires=|Max-Age=/i);
      expect((await readSharedPreview(id, key))?.packages[0].status).toBe(
        "DRAFT",
      );
      expect(await sharedPreviewAsset(id, key, asset.id)).toMatchObject({
        library_key: "patagonia",
      });
      expect(await readSharedPreview(id)).toBeNull();
      expect(await sharedPreviewAsset(id, undefined, asset.id)).toBeNull();
      expect(await readPublicMedia(site.id, asset.id)).toBeNull();
    } finally {
      vi.useRealTimers();
    }

    expect(
      (await call("DELETE", { id }, manager, undefined, shareHandler)).data,
    ).toEqual({ link: null });
    expect(await openPreviewLink(key)).toBeNull();
    const rejected = await call(
      "POST",
      { key },
      undefined,
      undefined,
      openHandler,
    );
    expect(rejected.status).toBe(404);
    expect(rejected.headers["Set-Cookie"]).toBeUndefined();
    expect(await readSharedPreview(id, key)).toBeNull();
    expect(await sharedPreviewAsset(id, key, asset.id)).toBeNull();
    const replacement = await issue();
    expect(replacement.status).toBe(201);
    expect(replacement.data.link).toMatchObject({
      expiresAt: expect.any(String),
    });
    expect((await patch(manager)).status).toBe(409);
    expect(
      (await call("DELETE", { id }, manager, undefined, shareHandler)).data,
    ).toEqual({ link: replacement.data.link });
    expect(await openPreviewLink(key)).toBeNull();
  });

  it("follows saved designs, package drafts and current images without replacing the review link", async () => {
    const { site, item, content, asset } = await packageWorkspace();
    const otherSite = await packageWorkspace(other);
    const created = await call(
      "POST",
      { version: site.version },
      manager,
      undefined,
      shareHandler,
    );
    const { id } = created.data.link as { id: string };
    const key = String(created.data.path).split("#")[1];
    const initial = await readSharedPreview(id, key);
    expect(initial?.document.name).toBe(site.document.name);
    expect(initial?.packages[0].content.title).toBe(content.title);
    expect(await sharedPreviewAsset(id, key, asset.id)).toMatchObject({
      library_key: "patagonia",
    });
    const newPhoto = await registerWebsiteLibraryImage(manager, {
      libraryKey: "brasil",
    });
    const banner = await registerWebsiteLibraryImage(manager, {
      libraryKey: "iguazu",
    });
    expect(await sharedPreviewAsset(id, key, newPhoto.id)).toBeNull();
    expect(await sharedPreviewAsset(id, key, banner.id)).toBeNull();
    await mutatePackage(manager, {
      action: "save",
      id: item.id,
      expectedVersion: item.version,
      content: {
        ...content,
        title: "Título actualizado",
        coverAssetId: newPhoto.id,
        services: [
          { name: "Vuelo", status: "UNKNOWN", detail: "Nota interna" },
        ],
      },
    });
    const document = structuredClone(site.document);
    document.name = "Diseño actualizado";
    document.pages[0].elements.push({
      ...createWebsiteElement("image"),
      type: "image",
      assetId: banner.id,
      alt: "Cabecera nueva",
    });
    await mutateWebsite(manager, {
      action: "save",
      expectedVersion: site.version,
      document,
    });
    const shared = await readSharedPreview(id, key);
    expect(shared?.document).toEqual(document);
    expect(shared?.packages[0].content.title).toBe("Título actualizado");
    expect(shared?.packages[0].status).toBe("DRAFT");
    expect(shared?.packages[0].content.services).toEqual([]);
    expect(await openPreviewLink(key)).toEqual(created.data.link);
    expect(await sharedPreviewAsset(id, key, asset.id)).toBeNull();
    expect(await sharedPreviewAsset(id, key, newPhoto.id)).toMatchObject({
      library_key: "brasil",
    });
    expect(await sharedPreviewAsset(id, key, banner.id)).toMatchObject({
      library_key: "iguazu",
    });
    expect(await sharedPreviewAsset(id, undefined, newPhoto.id)).toBeNull();
    expect(await sharedPreviewAsset(id, key, otherSite.asset.id)).toBeNull();
    expect((await readPublishedWebsite(site.id))?.document).toEqual(
      site.document,
    );
    expect(await readPublicMedia(site.id, newPhoto.id)).toBeNull();
    expect(await readPublicMedia(site.id, banner.id)).toBeNull();
    try {
      vi.stubEnv("OFISTUR_WEBSITES_PILOT_AGENCY_ID", String(other.id_agency));
      expect(await readSharedPreview(id, key)).toBeNull();
      expect(await sharedPreviewAsset(id, key, newPhoto.id)).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
    await prisma.websitePreviewLink.update({
      where: { id },
      data: { expires_at: new Date(0) },
    });
    expect(
      (
        await call(
          "PATCH",
          { id, expiresAt: null },
          manager,
          undefined,
          shareHandler,
        )
      ).status,
    ).toBe(409);
    expect(await openPreviewLink(key)).toBeNull();
    expect(await readSharedPreview(id, key)).toBeNull();
    expect(await sharedPreviewAsset(id, key, newPhoto.id)).toBeNull();
  });

  it("adds new packages and withdraws paused or archived proposals and their media from the same link", async () => {
    const { site, item, content, asset } = await packageWorkspace();
    const created = await call(
      "POST",
      { version: site.version },
      manager,
      undefined,
      shareHandler,
    );
    const { id } = created.data.link as { id: string };
    const key = String(created.data.path).split("#")[1];
    const gallery = await registerWebsiteLibraryImage(manager, {
      libraryKey: "italia",
    });
    const added = await mutatePackage(
      manager,
      {
        action: "create",
        slug: "italia",
        content: {
          ...content,
          title: "Nuevo viaje",
          coverAssetId: null,
          galleryAssetIds: [gallery.id],
        },
      },
      "item",
    );
    const visible = async () =>
      (await readSharedPreview(id, key))?.packages.map((p) => p.slug).sort();
    expect(await visible()).toEqual(["italia", "prueba"]);
    expect(await sharedPreviewAsset(id, key, gallery.id)).toMatchObject({
      library_key: "italia",
    });
    await mutatePackage(manager, {
      action: "archive",
      id: added.package.id,
      expectedVersion: added.package.version,
    });
    expect(await visible()).toEqual(["prueba"]);
    expect(await sharedPreviewAsset(id, key, gallery.id)).toBeNull();
    const live = await mutatePackage(
      manager,
      { action: "publish", id: item.id, expectedVersion: item.version },
      "item",
    );
    const changed = await mutatePackage(
      manager,
      {
        action: "save",
        id: item.id,
        expectedVersion: live.package.version,
        content: { ...content, title: "Revisión pendiente" },
      },
      "item",
    );
    expect((await readSharedPreview(id, key))?.packages[0].content.title).toBe(
      "Revisión pendiente",
    );
    expect(
      (await readPublishedWebsite(site.id))?.packages[0].content.title,
    ).toBe(content.title);
    await mutatePackage(manager, {
      action: "pause",
      id: item.id,
      expectedVersion: changed.package.version,
    });
    expect(await visible()).toEqual([]);
    expect(await sharedPreviewAsset(id, key, asset.id)).toBeNull();
    await call("DELETE", { id }, manager, undefined, shareHandler);
    expect(await readSharedPreview(id, key)).toBeNull();
  });

  it("immediately updates public pages and media after package publication changes", async () => {
    const { site, content, item } = await packageWorkspace();
    const cover = content.coverAssetId!;
    const gallery = await registerWebsiteLibraryImage(manager, {
      libraryKey: "iguazu",
    });
    const replacement = await registerWebsiteLibraryImage(manager, {
      libraryKey: "brasil",
    });
    expect((await readPublishedWebsite(site.id))!.packages).toEqual([]);
    expect(await readPublicMedia(site.id, cover)).toBeNull();
    let result = await mutatePackage(manager, {
      action: "save",
      id: item.id,
      expectedVersion: item.version,
      content: { ...content, galleryAssetIds: [gallery.id] },
    });
    let current = result.packages[0];
    result = await mutatePackage(manager, {
      action: "publish",
      id: current.id,
      expectedVersion: current.version,
    });
    current = result.packages[0];
    expect(await readPublicMedia(site.id, cover)).toBe("/images/patagonia.jpg");
    expect(await readPublicMedia(site.id, gallery.id)).toBe(
      "/images/iguazu.jpg",
    );
    expect(await readPublicMedia(site.id, replacement.id)).toBeNull();

    result = await mutatePackage(manager, {
      action: "save",
      id: current.id,
      expectedVersion: current.version,
      content: {
        ...current.content,
        title: "Nueva propuesta privada",
        coverAssetId: replacement.id,
      },
    });
    current = result.packages[0];
    expect(
      (await readPublishedWebsite(site.id))!.packages[0].content.title,
    ).toBe(content.title);
    expect(await readPublicMedia(site.id, cover)).toBe("/images/patagonia.jpg");
    expect(await readPublicMedia(site.id, replacement.id)).toBeNull();
    result = await mutatePackage(manager, {
      action: "pause",
      id: current.id,
      expectedVersion: current.version,
    });
    current = result.packages[0];
    expect((await readPublishedWebsite(site.id))!.packages).toEqual([]);
    expect(await readPublicMedia(site.id, cover)).toBeNull();
    expect(await readPublicMedia(site.id, gallery.id)).toBeNull();
    result = await mutatePackage(manager, {
      action: "publish",
      id: current.id,
      expectedVersion: current.version,
    });
    current = result.packages[0];
    expect(
      (await readPublishedWebsite(site.id))!.packages[0].content.title,
    ).toBe("Nueva propuesta privada");
    expect(await readPublicMedia(site.id, replacement.id)).toBe(
      "/images/brasil.jpg",
    );
    expect(await readPublicMedia(site.id, cover)).toBeNull();
    await mutatePackage(manager, {
      action: "archive",
      id: current.id,
      expectedVersion: current.version,
    });
    expect((await readPublishedWebsite(site.id))!.packages).toEqual([]);
    expect(await readPublicMedia(site.id, replacement.id)).toBeNull();
  });

  it("expires public package images at Argentina midnight without a write or cache reset", async () => {
    const { site, content, item } = await packageWorkspace();
    content.schedule = {
      mode: "FIXED",
      departures: [{ date: "2099-01-01", returnDate: "" }],
      periods: [],
    };
    let result = await mutatePackage(manager, {
      action: "save",
      id: item.id,
      expectedVersion: item.version,
      content,
    });
    const saved = result.packages[0];
    result = await mutatePackage(manager, {
      action: "publish",
      id: saved.id,
      expectedVersion: saved.version,
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2099-01-02T02:59:59Z"));
      expect((await readPublishedWebsite(site.id))!.packages).toHaveLength(1);
      expect(await readPublicMedia(site.id, content.coverAssetId!)).toBe(
        "/images/patagonia.jpg",
      );
      vi.setSystemTime(new Date("2099-01-02T03:00:00Z"));
      expect((await readPublishedWebsite(site.id))!.packages).toEqual([]);
      expect(await readPublicMedia(site.id, content.coverAssetId!)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a publication pointer to another site's revision and foreign media", async () => {
    const { site, content } = await packageWorkspace();
    const foreign = (await createWebsite(other))!;
    expect(await readPublicMedia(foreign.id, content.coverAssetId!)).toBeNull();
    const foreignRow = await prisma.website.findUniqueOrThrow({
      where: { public_id: foreign.id },
    });
    await prisma.website.update({
      where: { public_id: site.id },
      data: { published_revision_id: foreignRow.draft_revision_id },
    });
    expect(await readPublishedWebsite(site.id)).toBeNull();
    expect(await readPublicMedia(site.id, content.coverAssetId!)).toBeNull();
  });

  it("enforces package permissions within the service and preserves immutable revisions", async () => {
    const { site, content, item } = await packageWorkspace();
    await expect(listPackages(seller)).rejects.toMatchObject({ status: 403 });
    await expect(
      mutatePackage(seller, {
        action: "save",
        id: item.id,
        expectedVersion: item.version,
        content,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      mutatePackage(administrator, {
        action: "publish",
        id: item.id,
        expectedVersion: item.version,
      }),
    ).rejects.toMatchObject({ status: 403 });
    const published = (
      await mutatePackage(manager, {
        action: "publish",
        id: item.id,
        expectedVersion: item.version,
      })
    ).packages[0];
    const saved = (
      await mutatePackage(administrator, {
        action: "save",
        id: item.id,
        expectedVersion: published.version,
        content: { ...content, title: "Título privado nuevo" },
      })
    ).packages[0];
    expect(
      (await readPublishedWebsite(site.id))!.packages[0].content.title,
    ).toBe(content.title);
    expect(saved.hasUnpublishedChanges).toBe(true);
    const restored = (
      await mutatePackage(manager, {
        action: "restore",
        id: item.id,
        expectedVersion: saved.version,
        revisionId: item.revisions[0].id,
      })
    ).packages[0];
    expect(restored.content.title).toBe(content.title);
    expect(restored.revisions).toHaveLength(3);
    const original = await prisma.webPackageRevision.findUnique({
      where: { public_id: item.revisions[0].id },
    });
    expect(original!.content).toEqual(content);
  });

  it("allows one package writer per expected version without losing the winning draft", async () => {
    const { content, item } = await packageWorkspace();
    const results = await Promise.allSettled(
      ["Cambio A", "Cambio B"].map((title) =>
        mutatePackage(manager, {
          action: "save",
          id: item.id,
          expectedVersion: item.version,
          content: { ...content, title },
        }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      results
        .filter((r) => r.status === "rejected")
        .map((r) => r.status === "rejected" && r.reason.status),
    ).toEqual([409]);
    const [current] = await listPackages(manager);
    expect(["Cambio A", "Cambio B"]).toContain(current.content.title);
    expect(current.revisions).toHaveLength(2);
  });

  it.each(["remove-template", "route-collision"])(
    "serializes package/design publication: %s",
    async (scenario) => {
      const { site, item } = await packageWorkspace();
      const document = structuredClone(site.document);
      if (scenario === "remove-template")
        document.pages = document.pages.filter((p) => !p.packageTemplate);
      else
        document.pages.push({
          id: "pg_conflict",
          title: "Otra página",
          path: "/viajes/prueba",
          elements: [createWebsiteElement("text")],
        });
      const saved = (await mutateWebsite(manager, {
        action: "save",
        expectedVersion: site.version,
        document,
      }))!;
      const results = await Promise.allSettled([
        mutateWebsite(manager, {
          action: "publish",
          expectedVersion: saved.version,
        }),
        mutatePackage(manager, {
          action: "publish",
          id: item.id,
          expectedVersion: item.version,
        }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        results
          .filter((r) => r.status === "rejected")
          .map((r) => r.status === "rejected" && r.reason.status),
      ).toEqual([422]);
      const published = (await readPublishedWebsite(site.id))!;
      if (published.packages.length) {
        expect(published.document.pages.some((p) => p.packageTemplate)).toBe(
          true,
        );
        expect(
          published.document.pages.some(
            (p) => !p.packageTemplate && p.path === "/viajes/prueba",
          ),
        ).toBe(false);
      }
    },
  );

  it("creates once per agency and keeps draft edits private until explicit publication", async () => {
    const first = (await createWebsite(manager))!;
    expect(first.version).toBe(1);
    expect(first.isPublished).toBe(false);
    expect(await readPublishedWebsite(first.id)).toBeNull();
    await expect(createWebsite(manager)).rejects.toMatchObject({ status: 409 });
    const published = (await mutateWebsite(manager, {
      action: "publish",
      expectedVersion: first.version,
    }))!;
    const edited = structuredClone(published.document);
    edited.name = "Nombre nuevo en borrador";
    const saved = (await mutateWebsite(manager, {
      action: "save",
      expectedVersion: published.version,
      document: edited,
    }))!;
    expect(saved.document.name).toBe(edited.name);
    expect((await readPublishedWebsite(first.id))?.document.name).toBe(
      first.document.name,
    );
    const republished = (await mutateWebsite(manager, {
      action: "publish",
      expectedVersion: saved.version,
    }))!;
    expect((await readPublishedWebsite(first.id))?.document.name).toBe(
      edited.name,
    );
    await mutateWebsite(manager, {
      action: "unpublish",
      expectedVersion: republished.version,
    });
    expect(await readPublishedWebsite(first.id)).toBeNull();
  });

  it("restores a historic revision as a new draft without overwriting history or public content", async () => {
    const first = (await createWebsite(manager))!;
    const doc = structuredClone(first.document);
    doc.name = "Segunda revisión";
    const saved = (await mutateWebsite(manager, {
      action: "save",
      expectedVersion: first.version,
      document: doc,
    }))!;
    const published = (await mutateWebsite(manager, {
      action: "publish",
      expectedVersion: saved.version,
    }))!;
    const restored = (await mutateWebsite(manager, {
      action: "restore",
      expectedVersion: published.version,
      revisionId: first.revisions[0].id,
    }))!;
    expect(restored.document).toEqual(first.document);
    expect(restored.revisions).toHaveLength(3);
    expect((await readPublishedWebsite(first.id))?.document.name).toBe(
      "Segunda revisión",
    );
    const original = await prisma.websiteRevision.findUnique({
      where: { public_id: first.revisions[0].id },
    });
    expect(original?.document).toEqual(first.document);
  });

  it("rejects foreign revision restoration and foreign images, rolling back the claimed version", async () => {
    const first = (await createWebsite(manager))!;
    const second = (await createWebsite(other))!;
    await expect(
      mutateWebsite(manager, {
        action: "restore",
        expectedVersion: first.version,
        revisionId: second.revisions[0].id,
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await readWebsite(manager))?.version).toBe(first.version);
    const image = await registerWebsiteLibraryImage(other, {
      libraryKey: "iguazu",
    });
    const doc = structuredClone(first.document);
    doc.pages[0].elements.push({
      ...createWebsiteElement("image"),
      type: "image",
      assetId: image.id,
      alt: "Imagen",
    });
    await expect(
      mutateWebsite(manager, {
        action: "save",
        expectedVersion: first.version,
        document: doc,
      }),
    ).rejects.toMatchObject({ status: 422 });
    expect((await readWebsite(manager))?.version).toBe(first.version);
    expect(await readPrivateMedia(manager, image.id)).toBeNull();
  });

  it("allows exactly one concurrent writer and preserves the winning document", async () => {
    const first = (await createWebsite(manager))!;
    const a = structuredClone(first.document);
    a.name = "Cambio A";
    const b = structuredClone(first.document);
    b.name = "Cambio B";
    const results = await Promise.allSettled(
      [a, b].map((document) =>
        mutateWebsite(manager, {
          action: "save",
          expectedVersion: first.version,
          document,
        }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected");
    expect(failed?.status === "rejected" && failed.reason).toMatchObject({
      status: 409,
    });
    const current = (await readWebsite(manager))!;
    expect(current.revisions).toHaveLength(2);
    expect(["Cambio A", "Cambio B"]).toContain(current.document.name);
  });

  it("rejects incomplete publication atomically", async () => {
    const first = (await createWebsite(manager))!;
    const doc = structuredClone(first.document);
    doc.pages[0].elements.push(createWebsiteElement("image"));
    const saved = (await mutateWebsite(manager, {
      action: "save",
      expectedVersion: first.version,
      document: doc,
    }))!;
    await expect(
      mutateWebsite(manager, {
        action: "publish",
        expectedVersion: saved.version,
      }),
    ).rejects.toMatchObject({ status: 422, code: "publication-incomplete" });
    const current = (await readWebsite(manager))!;
    expect(current.version).toBe(saved.version);
    expect(current.isPublished).toBe(false);
    expect(current.revisions).toHaveLength(2);
  });

  it("serves only approved media referenced by the currently published revision", async () => {
    const first = (await createWebsite(manager))!;
    const image = await registerWebsiteLibraryImage(manager, {
      libraryKey: "iguazu",
    });
    const unused = await registerWebsiteLibraryImage(manager, {
      libraryKey: "brasil",
    });
    const sameImage = await registerWebsiteLibraryImage(manager, {
      libraryKey: "iguazu",
    });
    expect(sameImage.id).toBe(image.id);
    expect(await readPublicMedia(first.id, image.id)).toBeNull();
    const doc = structuredClone(first.document);
    doc.pages[0].elements.push({
      ...createWebsiteElement("image"),
      type: "image",
      assetId: image.id,
      alt: "Iguazú",
    });
    const saved = (await mutateWebsite(manager, {
      action: "save",
      expectedVersion: first.version,
      document: doc,
    }))!;
    const published = (await mutateWebsite(manager, {
      action: "publish",
      expectedVersion: saved.version,
    }))!;
    expect(await readPublicMedia(first.id, image.id)).toBe(
      "/images/iguazu.jpg",
    );
    expect(await readPublicMedia(first.id, unused.id)).toBeNull();
    await mutateWebsite(manager, {
      action: "unpublish",
      expectedVersion: published.version,
    });
    expect(await readPublicMedia(first.id, image.id)).toBeNull();
  });

  it("enforces live permissions and same-origin writes through the HTTP adapter", async () => {
    expect((await call("GET")).status).toBe(401);
    expect(
      (await call("POST", {}, manager, "https://unrelated.example")).status,
    ).toBe(403);
    expect((await call("GET", undefined, seller)).status).toBe(403);
    const created = await call("POST", {}, manager);
    expect(created.status).toBe(201);
    expect(created.headers["Cache-Control"]).toContain("no-store");
    expect(
      (
        await call(
          "PATCH",
          { action: "publish", expectedVersion: 1 },
          administrator,
        )
      ).status,
    ).toBe(403);
    const state = (await readWebsite(manager))!;
    const doc = structuredClone(state.document);
    doc.name = "Edición administrativa";
    expect(
      (
        await call(
          "PATCH",
          { action: "save", expectedVersion: state.version, document: doc },
          administrator,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          "PATCH",
          {
            action: "save",
            expectedVersion: 2,
            document: doc,
            id_agency: other.id_agency,
          },
          manager,
        )
      ).status,
    ).toBe(422);
    await prisma.user.update({
      where: { id_user: manager.id_user },
      data: { role: "vendedor" },
    });
    expect((await call("GET", undefined, manager)).status).toBe(403);
  });
});
