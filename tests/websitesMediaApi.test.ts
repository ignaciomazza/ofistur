import { Readable } from "node:stream";
import type { S3ClientConfig } from "@aws-sdk/client-s3";
import type { Prisma, WebMediaAsset } from "@prisma/client";
import type { NextApiRequest, NextApiResponse } from "next";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPackageContent } from "@/lib/web-packages/content";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import { WEBSITE_UPLOAD_LIMITS } from "@/lib/websites/media-uploads";
import { isAgencyLogoKey } from "@/services/agency-logo-storage";
import { websiteMediaStorage } from "@/services/websites/media-store";
import mediaHandler from "@/pages/api/websites/media";
import uploadHandler from "@/pages/api/websites/media/upload";
import privateHandler from "@/pages/api/websites/media/[assetId]";
import publicHandler from "@/pages/api/public/websites/[websiteId]/media/[assetId]";

const mocks = vi.hoisted(() => ({
  transport: vi.fn(),
  resolveAuth: vi.fn(),
  authUser: vi.fn(),
  findWebsite: vi.fn(),
  published: vi.fn(),
  findFirst: vi.fn(),
  findMany: vi.fn(),
  create: vi.fn(),
  aggregate: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@aws-sdk/client-s3", async (importOriginal) => {
  const sdk = await importOriginal<typeof import("@aws-sdk/client-s3")>();
  return {
    ...sdk,
    S3: class extends sdk.S3 {
      constructor(config: S3ClientConfig) {
        super({ ...config, requestHandler: { handle: mocks.transport } });
      }
    },
  };
});
vi.mock("@/lib/auth", () => ({ resolveAuth: mocks.resolveAuth }));
vi.mock("@/lib/prisma", () => ({
  default: {
    user: { findFirst: mocks.authUser },
    website: { findUnique: mocks.findWebsite },
    webMediaAsset: { findFirst: mocks.findFirst, findMany: mocks.findMany },
    $queryRaw: mocks.published,
    $transaction: mocks.transaction,
  },
}));

const siteId = "11111111-1111-4111-8111-111111111111";
const assetId = "22222222-2222-4222-8222-222222222222";
const auth = { id_user: 1, id_agency: 1, role: "gerente" };
const urlQuery = { websiteId: siteId, assetId };
const host = "ofistur.example.invalid";
const bucket = "website-media-test";
const objects = new Map<string, Buffer>();
let asset: WebMediaAsset | undefined;

function objectPath() {
  return `/${bucket}/${asset?.storage_key}`;
}

function objectResponse(
  statusCode: number,
  body: Buffer | string,
  headers: Record<string, string> = {},
) {
  return {
    response: {
      statusCode,
      headers,
      body: Readable.from([Buffer.from(body)]),
    },
  };
}

function objectError(status: number, code: string) {
  return objectResponse(status, `<Error><Code>${code}</Code></Error>`);
}

async function request(
  handler: typeof mediaHandler,
  query: NextApiRequest["query"] = {},
  image?: Buffer,
) {
  const headers: Record<string, unknown> = {};
  let status = 200;
  let data: unknown;
  const req = Object.assign(Readable.from(image ? [image] : []), {
    method: image ? "POST" : "GET",
    query,
    headers: {
      host,
      ...(image && {
        origin: `https://${host}`,
        "content-type": "image/png",
        "x-website-file-name": "Foto.png",
      }),
    },
  });
  const res = {
    setHeader(name: string, value: unknown) {
      headers[name] = value;
    },
    status(code: number) {
      status = code;
      return this;
    },
    send(body: unknown) {
      data = body;
    },
    json(body: unknown) {
      data = body;
    },
    end() {},
  };
  await handler(
    req as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return { status, data, headers };
}

async function upload() {
  const png = await sharp({
    create: { width: 4, height: 4, channels: 3, background: "#496980" },
  })
    .png()
    .toBuffer();
  return request(uploadHandler, {}, png);
}

function publishImageUsage(kind: "page" | "package") {
  const document = createWebsiteDocument("Agencia");
  const packageRows = [];
  if (kind === "page") {
    document.shared = {
      header: [
        {
          ...createWebsiteElement("image"),
          type: "image",
          assetId,
          alt: "Foto",
        },
      ],
      footer: [],
    };
  } else {
    const content = createPackageContent();
    Object.assign(content, {
      title: "Propuesta pública",
      summary: "Una propuesta para comprobar la lectura pública del catálogo.",
      destination: "Patagonia",
      coverAssetId: assetId,
      coverAlt: "Lago de prueba",
      scope: "El vendedor prepara una propuesta según cada consulta.",
      contact: { name: "Equipo", whatsapp: "5491100000000" },
    });
    content.duration.mode =
      content.pricing.mode =
      content.schedule.mode =
        "ON_REQUEST";
    packageRows.push({
      id: siteId,
      slug: "prueba",
      status: "PUBLISHED",
      content,
    });
  }
  mocks.published.mockResolvedValue([{ ...asset, document, packageRows }]);
}

beforeEach(() => {
  vi.resetAllMocks();
  objects.clear();
  asset = undefined;
  for (const [key, value] of Object.entries({
    OFISTUR_WEBSITES_LOCAL_BUILD: "",
    OFISTUR_WEBSITES_MEDIA_BUCKET: bucket,
    DATABASE_URL: "postgresql://fake@127.0.0.1:5432/ofistur_websites_local",
    DIRECT_URL: "",
    SHADOW_DATABASE_URL: "",
    PRISMA_USE_DIRECT_IN_DEV: "false",
    SPACES_ENDPOINT: "https://spaces.example.invalid",
    SPACES_REGION: "us-east-1",
    SPACES_ACCESS_KEY: "fake-access-key",
    SPACES_ACCES_KEY: "",
    SPACES_SECRET_KEY: "fake-secret-key",
    SPACES_FILES_BUCKET: "attachments-test",
    SPACES_BUCKET: "attachments-test",
    WEBSITES_BACKOFFICE_HOSTS: host,
  }))
    vi.stubEnv(key, value);

  mocks.resolveAuth.mockResolvedValue(auth);
  mocks.authUser.mockResolvedValue({ role: "gerente" });
  mocks.findWebsite.mockResolvedValue({ id_website: 5 });
  mocks.published.mockResolvedValue([]);
  mocks.findMany.mockResolvedValue([]);
  mocks.findFirst.mockImplementation(async ({ where }) =>
    where.id_agency === asset?.id_agency ? asset : null,
  );
  mocks.create.mockImplementation(async ({ data }) => ({
    ...data,
    public_id: assetId,
  }));
  mocks.aggregate.mockResolvedValue({ _count: 0, _sum: { size_bytes: 0 } });
  mocks.transaction.mockImplementation(async (callback) => {
    let pending: WebMediaAsset | undefined;
    const result = await callback({
      $queryRaw: async () => [{ id_website: 5 }],
      webMediaAsset: {
        findFirst: mocks.findFirst,
        aggregate: mocks.aggregate,
        create: async (args: {
          data: Prisma.WebMediaAssetUncheckedCreateInput;
        }) => (pending = await mocks.create(args)),
      },
    });
    asset = pending ?? asset;
    return result;
  });
  mocks.transport.mockImplementation(async (outgoing) => {
    if (outgoing.method === "PUT") {
      objects.set(outgoing.path, Buffer.from(outgoing.body));
      return objectResponse(200, "");
    }
    const data = objects.get(outgoing.path);
    return data
      ? objectResponse(200, data, { "content-length": String(data.length) })
      : objectError(404, "NoSuchKey");
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("website media API with a simulated Spaces transport", () => {
  it("shares only the logo bucket in the production pilot and keeps draft media private", async () => {
    vi.stubEnv("OFISTUR_WEBSITES_MEDIA_BUCKET", undefined);
    vi.stubEnv("OFISTUR_WEBSITES_PILOT_AGENCY_ID", undefined);
    vi.stubEnv("SPACES_BUCKET", "agency-logos");
    expect(websiteMediaStorage()).toBeNull();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_TARGET_ENV", "production");
    vi.stubEnv("VERCEL_GIT_PROVIDER", "github");
    vi.stubEnv("VERCEL_GIT_REPO_OWNER", "ignaciomazza");
    vi.stubEnv("VERCEL_GIT_REPO_SLUG", "ofistur");
    vi.stubEnv("VERCEL_GIT_COMMIT_REF", "main");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "www.ofistur.com");
    expect(await upload()).toMatchObject({ status: 201 });
    expect(mocks.transport).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "PUT",
        path: expect.stringMatching(/^\/agency-logos\/website-media\/v1\/1\/5\/[a-f0-9]{64}\.webp$/),
        headers: expect.objectContaining({ "x-amz-acl": "private" }),
      }),
      expect.anything(),
    );
    expect((await request(privateHandler, urlQuery)).status).toBe(200);
    expect((await request(publicHandler, urlQuery)).status).toBe(404);
    vi.stubEnv("OFISTUR_WEBSITES_MEDIA_BUCKET", "");
    expect(websiteMediaStorage()).toBeNull();
    vi.stubEnv("OFISTUR_WEBSITES_MEDIA_BUCKET", undefined);
    vi.stubEnv("OFISTUR_WEBSITES_PILOT_AGENCY_ID", "0");
    expect(websiteMediaStorage()).toBeNull();
    vi.stubEnv("OFISTUR_WEBSITES_PILOT_AGENCY_ID", undefined);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(websiteMediaStorage()).toBeNull();
  });

  it("restricts logo confirmation and removal to the agency logo folder", () => {
    expect(isAgencyLogoKey("agencies/1/logo-123-abc.png", 1)).toBe(true);
    expect(isAgencyLogoKey("agencies/1/logo-123-abc.png", 2)).toBe(false);
    expect(isAgencyLogoKey("website-media/v1/1/5/image.webp", 1)).toBe(false);
    expect(isAgencyLogoKey("agencies/1/logo-x/../image.webp", 1)).toBe(false);
    expect(isAgencyLogoKey(null, 1)).toBe(false);
  });

  it("advertises the configured capability without contacting storage", async () => {
    const capability = async () => (await request(mediaHandler)).data;
    expect(await capability()).toMatchObject({
      upload: {
        enabled: true,
        maxBytes: WEBSITE_UPLOAD_LIMITS.maxBytes,
        batch: WEBSITE_UPLOAD_LIMITS.batch,
      },
    });
    vi.stubEnv("SPACES_SECRET_KEY", "");
    expect(await capability()).toMatchObject({ upload: { enabled: false } });
    vi.stubEnv("SPACES_SECRET_KEY", "fake-secret-key");
    vi.stubEnv("SPACES_ENDPOINT", "http://spaces.example.invalid");
    expect(await capability()).toMatchObject({ upload: { enabled: false } });
    vi.stubEnv("SPACES_ENDPOINT", "https://spaces.example.invalid");
    vi.stubEnv("OFISTUR_WEBSITES_MEDIA_BUCKET", "");
    expect(await capability()).toMatchObject({ upload: { enabled: false } });
    expect(await upload()).toMatchObject({
      status: 503,
      data: {
        code: "media-uploads-disabled",
        error: expect.stringContaining(
          "configurado el almacenamiento de imágenes",
        ),
      },
    });
    vi.stubEnv("OFISTUR_WEBSITES_MEDIA_BUCKET", bucket);
    vi.stubEnv("OFISTUR_WEBSITES_LOCAL_BUILD", "1");
    expect(await capability()).toMatchObject({ upload: { enabled: true } });
    vi.stubEnv(
      "DATABASE_URL",
      "postgresql://fake@127.0.0.1:5432/another_database",
    );
    expect(await capability()).toMatchObject({ upload: { enabled: false } });
    expect(await upload()).toMatchObject({ status: 503 });
    expect(mocks.transport).not.toHaveBeenCalled();
  });

  it("writes a private WebP, reuses the same asset and repairs a missing object", async () => {
    expect(await upload()).toMatchObject({
      status: 201,
      data: {
        reused: false,
        media: {
          id: assetId,
          previewUrl: `/api/websites/media/${assetId}`,
          source: "LOCAL_UPLOAD",
        },
      },
    });
    expect(objectPath()).toMatch(
      /^\/website-media-test\/website-media\/v1\/1\/5\/[a-f0-9]{64}\.webp$/,
    );
    expect(mocks.transport).toHaveBeenCalledWith(
      expect.objectContaining({
        hostname: "spaces.example.invalid",
        method: "PUT",
        path: objectPath(),
        headers: expect.objectContaining({
          "x-amz-acl": "private",
          "content-type": "image/webp",
        }),
      }),
      expect.anything(),
    );
    const bytes = objects.get(objectPath());
    expect(bytes?.subarray(8, 12).toString()).toBe("WEBP");
    expect(await request(privateHandler, urlQuery)).toMatchObject({
      status: 200,
      data: bytes,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "image/webp",
      },
    });
    objects.clear();
    expect(await request(privateHandler, urlQuery)).toMatchObject({
      status: 404,
    });
    expect(await upload()).toMatchObject({
      status: 201,
      data: { reused: true, media: { id: assetId } },
    });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(objects.get(objectPath())).toEqual(bytes);
  });

  it.each(["page", "package"] as const)(
    "reads public bytes only while the published %s uses the image",
    async (kind) => {
      await upload();
      mocks.transport.mockClear();
      expect(await request(publicHandler, urlQuery)).toMatchObject({
        status: 404,
      });
      expect(mocks.transport).not.toHaveBeenCalled();
      publishImageUsage(kind);
      expect(await request(publicHandler, urlQuery)).toMatchObject({
        status: 200,
        data: objects.get(objectPath()),
        headers: { "Cache-Control": "no-store", "Content-Type": "image/webp" },
      });
      mocks.published.mockResolvedValue([
        {
          ...asset,
          document: createWebsiteDocument("Agencia"),
          packageRows: [],
        },
      ]);
      expect(await request(publicHandler, urlQuery)).toMatchObject({
        status: 404,
      });
      expect(mocks.transport).toHaveBeenCalledTimes(1);
    },
  );

  it("blocks foreign agencies, attached files and local paths before contacting Spaces", async () => {
    await upload();
    mocks.transport.mockClear();
    mocks.resolveAuth.mockResolvedValueOnce({ ...auth, id_agency: 2 });
    expect(await request(privateHandler, urlQuery)).toMatchObject({
      status: 404,
    });
    for (const storage_key of [
      "agencies/1/files/booking-1/photo.webp",
      `uploads/1/5/${"a".repeat(64)}.webp`,
      `website-media/v1/1/6/${"a".repeat(64)}.webp`,
    ]) {
      mocks.findFirst.mockResolvedValueOnce({ ...asset, storage_key });
      expect(await request(privateHandler, urlQuery)).toMatchObject({
        status: 404,
      });
    }
    vi.stubEnv("OFISTUR_WEBSITES_LOCAL_BUILD", "1");
    expect(await request(privateHandler, urlQuery)).toMatchObject({
      status: 404,
    });
    expect(mocks.transport).not.toHaveBeenCalled();
  });

  it("rolls back a failed upload and allows a retry to complete", async () => {
    mocks.transport.mockResolvedValueOnce(
      objectError(503, "ServiceUnavailable"),
    );
    expect(await upload()).toMatchObject({
      status: 503,
      data: { code: "media-storage-unavailable" },
    });
    expect(await request(privateHandler, urlQuery)).toMatchObject({
      status: 404,
    });
    expect(await upload()).toMatchObject({
      status: 201,
      data: { reused: false },
    });
  });

  it("reports storage failures without serving oversized or truncated objects", async () => {
    await upload();
    for (const response of [
      objectError(403, "AccessDenied"),
      objectError(404, "NoSuchBucket"),
      objectResponse(200, Buffer.alloc(WEBSITE_UPLOAD_LIMITS.maxBytes + 1)),
      objectResponse(200, "truncated", { "content-length": "999" }),
    ]) {
      mocks.transport.mockResolvedValueOnce(response);
      expect(await request(privateHandler, urlQuery)).toMatchObject({
        status: 503,
        data: { code: "media-storage-unavailable" },
      });
    }
  });
});
