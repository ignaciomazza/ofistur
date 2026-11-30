import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth";
import { WEBSITE_UPLOAD_LIMITS } from "@/lib/websites/media-uploads";
const mocks = vi.hoisted(() => ({
  website: { findUnique: vi.fn() },
  webMediaAsset: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
  },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  write: vi.fn(),
  read: vi.fn(),
  prepare: vi.fn(),
  published: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  default: {
    website: mocks.website,
    webMediaAsset: mocks.webMediaAsset,
    $queryRaw: mocks.$queryRaw,
    $transaction: mocks.$transaction,
  },
}));
vi.mock("@/lib/auth", () => ({ resolveAuth: vi.fn() }));
vi.mock("@/services/websites/image-processing", () => ({
  prepareWebsiteImage: mocks.prepare,
}));
vi.mock("@/services/websites/publication", () => ({
  readPublishedMediaAsset: mocks.published,
}));
vi.mock("@/services/websites/local-media-store", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/services/websites/local-media-store")
  >()),
  createLocalWebsiteMediaStore: () => ({
    write: mocks.write,
    read: mocks.read,
  }),
}));
import {
  uploadWebsiteMedia,
  readPrivateMedia,
  readPublicMedia,
  listWebsiteMedia,
} from "@/services/websites/media";
const auth = { id_user: 1, id_agency: 1, role: "gerente" } as AuthContext;
const publicId = "00000000-0000-4000-a000-000000000001";
const data = Buffer.from("normalized-image");
const key = `uploads/1/5/${"a".repeat(64)}.webp`;
const asset = {
  id_asset: 1,
  public_id: publicId,
  id_agency: 1,
  website_id: 5,
  source: "LOCAL_UPLOAD",
  storage_key: key,
  library_key: null,
  name: "Logo Mupu",
  mime_type: "image/webp",
  size_bytes: data.length,
  status: "READY",
  created_at: new Date(),
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OFISTUR_WEBSITES_LOCAL_BUILD", "1");
  vi.stubEnv(
    "DATABASE_URL",
    "postgresql://test@127.0.0.1:5432/ofistur_websites_local",
  );
  vi.stubEnv("DIRECT_URL", "");
  vi.stubEnv("SHADOW_DATABASE_URL", "");
  vi.stubEnv("PRISMA_USE_DIRECT_IN_DEV", "false");
  mocks.website.findUnique.mockResolvedValue({ id_website: 5 });
  mocks.$queryRaw.mockResolvedValue([{ id_website: 5 }]);
  mocks.webMediaAsset.findFirst.mockResolvedValue(null);
  mocks.webMediaAsset.aggregate.mockResolvedValue({
    _count: 0,
    _sum: { size_bytes: 0 },
  });
  mocks.webMediaAsset.create.mockResolvedValue(asset);
  mocks.write.mockResolvedValue(true);
  mocks.read.mockResolvedValue(data);
  mocks.prepare.mockResolvedValue({
    data,
    hash: "a".repeat(64),
    name: "Logo Mupu",
    mimeType: "image/webp",
  });
  mocks.$transaction.mockImplementation((callback) =>
    callback({
      $queryRaw: mocks.$queryRaw,
      webMediaAsset: mocks.webMediaAsset,
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
});
describe("agency-scoped website media", () => {
  it("stores one normalized file and records an agency-owned immutable asset without changing the site version", async () => {
    const result = await uploadWebsiteMedia(
      auth,
      Buffer.from("input"),
      "Logo.png",
      "image/png",
    );
    expect(result).toMatchObject({
      media: {
        id: publicId,
        name: "Logo Mupu",
        source: "LOCAL_UPLOAD",
        sizeBytes: data.length,
      },
      reused: false,
    });
    expect(mocks.write).toHaveBeenCalledWith(key, data);
    expect(mocks.webMediaAsset.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id_agency: 1,
        website_id: 5,
        storage_key: key,
        source: "LOCAL_UPLOAD",
        status: "READY",
      }),
    });
    expect(mocks.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 15000,
      isolationLevel: "ReadCommitted",
    });
  });
  it("reuses an existing image before quota checks and repairs its file if necessary", async () => {
    mocks.webMediaAsset.findFirst.mockResolvedValue(asset);
    expect(
      await uploadWebsiteMedia(auth, data, "copy.png", "image/png"),
    ).toMatchObject({ reused: true, media: { id: publicId } });
    expect(mocks.webMediaAsset.create).not.toHaveBeenCalled();
    expect(mocks.webMediaAsset.aggregate).not.toHaveBeenCalled();
    expect(mocks.write).toHaveBeenCalledWith(key, data);
  });
  it.each([
    { _count: WEBSITE_UPLOAD_LIMITS.maxFiles, _sum: { size_bytes: 0 } },
    { _count: 1, _sum: { size_bytes: WEBSITE_UPLOAD_LIMITS.maxTotalBytes } },
  ])("enforces storage quotas before writing a file", async (usage) => {
    mocks.webMediaAsset.aggregate.mockResolvedValue(usage);
    await expect(
      uploadWebsiteMedia(auth, data, "Logo.png", "image/png"),
    ).rejects.toMatchObject({ code: "media-quota" });
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.webMediaAsset.create).not.toHaveBeenCalled();
  });
  it("does not write a file when recording the asset fails", async () => {
    mocks.webMediaAsset.create.mockRejectedValue(new Error("database failure"));
    await expect(
      uploadWebsiteMedia(auth, data, "Logo.png", "image/png"),
    ).rejects.toThrow("database failure");
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it("blocks unauthorized roles and non-local destinations before processing data", async () => {
    await expect(
      uploadWebsiteMedia(
        { ...auth, role: "vendedor" },
        data,
        "Logo.png",
        "image/png",
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      listWebsiteMedia({ ...auth, role: "vendedor" }),
    ).rejects.toMatchObject({ status: 403 });
    vi.stubEnv("DATABASE_URL", "postgresql://remote.example/live");
    await expect(
      uploadWebsiteMedia(auth, data, "Logo.png", "image/png"),
    ).rejects.toMatchObject({ status: 503 });
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("does not expose private uploads from another agency or through a mismatched namespace", async () => {
    expect(await readPrivateMedia(auth, publicId)).toBeNull();
    mocks.webMediaAsset.findFirst.mockResolvedValue({
      ...asset,
      storage_key: key.replace("uploads/1/", "uploads/2/"),
    });
    expect(await readPrivateMedia(auth, publicId)).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("resolves an authorized public upload and preserves library redirects", async () => {
    mocks.published.mockResolvedValue(asset);
    expect(await readPublicMedia("site", publicId)).toEqual({
      data,
      mimeType: "image/webp",
    });
    expect(mocks.published).toHaveBeenCalledWith("site", publicId);
    const library = { ...asset, source: "LIBRARY", library_key: "patagonia" };
    mocks.published.mockResolvedValue(library);
    expect(await readPublicMedia("site", publicId)).toBe(
      "/images/patagonia.jpg",
    );
    mocks.webMediaAsset.findFirst.mockResolvedValue(library);
    expect(await readPrivateMedia(auth, publicId)).toBe(
      "/images/patagonia.jpg",
    );
  });
  it("does not read files or query assets again after publication authorization fails", async () => {
    mocks.published.mockResolvedValue(null);
    expect(await readPublicMedia("site", publicId)).toBeNull();
    expect(mocks.webMediaAsset.findFirst).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("keeps local namespace checks after public authorization", async () => {
    mocks.published.mockResolvedValue({
      ...asset,
      storage_key: key.replace("uploads/1/", "uploads/2/"),
    });
    expect(await readPublicMedia("site", publicId)).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
  });
});
