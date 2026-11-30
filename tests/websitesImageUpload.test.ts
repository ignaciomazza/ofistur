import { afterAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import { mkdir, mkdtemp, rm, readdir, symlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { prepareWebsiteImage } from "@/services/websites/image-processing";
import {
  createLocalWebsiteMediaStore,
  websiteLocalUploadsEnabled,
} from "@/services/websites/local-media-store";
import { readWebsiteImageUpload } from "@/services/websites/upload-request";
import {
  WEBSITE_UPLOAD_LIMITS,
  websiteUploadName,
} from "@/lib/websites/media-uploads";

const env = {
  OFISTUR_WEBSITES_LOCAL_BUILD: "1",
  DATABASE_URL:
    "postgresql://test@127.0.0.1:5432/ofistur_websites_local",
};
const directories: string[] = [];
async function directory() {
  await mkdir(path.join(process.cwd(), ".local", "media-tests"), {
    recursive: true,
  });
  const dir = await mkdtemp(
    path.join(process.cwd(), ".local", "media-tests", "storage-"),
  );
  directories.push(dir);
  return dir;
}
afterAll(async () => {
  await Promise.all(
    directories.map((dir) => rm(dir, { recursive: true, force: true })),
  );
});
const key = `uploads/1/2/${"a".repeat(64)}.webp`;
function request(chunks: Buffer[], headers: Record<string, string>) {
  return Object.assign(Readable.from(chunks), {
    headers,
  }) as unknown as IncomingMessage;
}

describe("website image uploads", () => {
  it("re-encodes PNG logos while retaining alpha and removing metadata", async () => {
    const input = await sharp({
      create: {
        width: 32,
        height: 20,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 0.5 },
      },
    })
      .png()
      .withMetadata()
      .toBuffer();
    const result = await prepareWebsiteImage(
      input,
      "logo-mupu.PNG",
      "image/png",
    );
    const meta = await sharp(result.data).metadata();
    expect(meta).toMatchObject({
      format: "webp",
      width: 32,
      height: 20,
      hasAlpha: true,
    });
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    const raw = await sharp(result.data).raw().toBuffer();
    expect(raw[3]).toBeGreaterThan(0);
    expect(raw[3]).toBeLessThan(255);
    expect(result.hash).toHaveLength(64);
    expect(result.name).toBe("logo mupu");
    expect(
      (await prepareWebsiteImage(input, "otra-copia.png", "image/png")).hash,
    ).toBe(result.hash);
  });
  it("orients and resizes photographs before storing them", async () => {
    const input = await sharp({
      create: { width: 3500, height: 100, channels: 3, background: "#aabbcc" },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const result = await prepareWebsiteImage(input, "Foto.jpg", "image/jpeg");
    expect(result.height).toBe(2400);
    expect(result.width).toBeLessThan(100);
    expect((await sharp(result.data).metadata()).orientation).toBeUndefined();
  });
  it.each([
    ["<svg xmlns='http://www.w3.org/2000/svg'/>", "image/svg+xml"],
    ["<script>bad()</script>", "image/png"],
    ["not an image", "image/webp"],
  ])("rejects unsupported or invalid image bytes", async (value, mime) => {
    await expect(
      prepareWebsiteImage(Buffer.from(value), "imagen.png", mime),
    ).rejects.toMatchObject({ status: 422 });
  });
  it("rejects a disguised type, oversized files and excessive dimensions", async () => {
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "white" },
    })
      .png()
      .toBuffer();
    await expect(
      prepareWebsiteImage(png, "fake.jpg", "image/jpeg"),
    ).rejects.toMatchObject({ code: "image-format" });
    await expect(
      prepareWebsiteImage(
        Buffer.alloc(WEBSITE_UPLOAD_LIMITS.maxBytes + 1),
        "large.png",
        "image/png",
      ),
    ).rejects.toMatchObject({ status: 413 });
    await expect(
      prepareWebsiteImage(Buffer.alloc(0), "empty.png", "image/png"),
    ).rejects.toMatchObject({ status: 413 });
    const wide = await sharp({
      create: { width: 10001, height: 1, channels: 3, background: "white" },
    })
      .png()
      .toBuffer();
    await expect(
      prepareWebsiteImage(wide, "wide.png", "image/png"),
    ).rejects.toMatchObject({ code: "image-dimensions" });
  });
  it("rejects animated WebP files", async () => {
    const frame = await sharp({
      create: { width: 2, height: 2, channels: 4, background: "red" },
    })
      .png()
      .toBuffer();
    const other = await sharp({
      create: { width: 2, height: 2, channels: 4, background: "blue" },
    })
      .png()
      .toBuffer();
    const animated = await sharp([frame, other], { join: { animated: true } })
      .webp()
      .toBuffer();
    expect((await sharp(animated).metadata()).pages).toBe(2);
    await expect(
      prepareWebsiteImage(animated, "animation.webp", "image/webp"),
    ).rejects.toMatchObject({ code: "image-animation" });
  });
  it("reads bounded binary requests and preserves Unicode file names", async () => {
    const data = Buffer.from("image bytes");
    const value = await readWebsiteImageUpload(
      request([data.subarray(0, 3), data.subarray(3)], {
        "content-type": "image/png",
        "x-website-file-name": encodeURIComponent("Logo de Mupú.png"),
      }),
    );
    expect(value).toEqual({
      data,
      filename: "Logo de Mupú.png",
      mimeType: "image/png",
    });
    await expect(
      readWebsiteImageUpload(
        request([], {
          "content-type": "image/png",
          "content-length": String(WEBSITE_UPLOAD_LIMITS.maxBytes + 1),
        }),
      ),
    ).rejects.toMatchObject({ status: 413 });
    await expect(
      readWebsiteImageUpload(
        request(
          [Buffer.alloc(4 * 1024 * 1024), Buffer.alloc(4 * 1024 * 1024 + 1)],
          { "content-type": "image/png" },
        ),
      ),
    ).rejects.toMatchObject({ status: 413 });
    await expect(
      readWebsiteImageUpload(request([], { "content-type": "image/png" })),
    ).rejects.toMatchObject({ status: 422 });
  });
  it("cleans file names without using them as storage paths", () => {
    expect(websiteUploadName("../../logo_mupu.png")).toBe("logo mupu");
    expect(websiteUploadName("C:\\folder\\mupu-logo.PNG")).toBe("mupu logo");
    expect(websiteUploadName("\u0000.png")).toBe("Imagen");
  });
  it.each([
    { ...env, OFISTUR_WEBSITES_LOCAL_BUILD: "0" },
    {
      ...env,
      DATABASE_URL:
        "postgresql://test@remote.example:5432/ofistur_websites_local",
    },
    {
      ...env,
      DATABASE_URL: "postgresql://test@127.0.0.1:5432/another_local_database",
    },
    { ...env, PRISMA_USE_DIRECT_IN_DEV: "true" },
    { ...env, DIRECT_URL: "postgresql://remote.example/live" },
  ])(
    "refuses storage outside the dedicated local environment",
    async (configuration) => {
      expect(websiteLocalUploadsEnabled(configuration)).toBe(false);
      const dir = await directory();
      await expect(
        createLocalWebsiteMediaStore(dir, configuration).write(
          key,
          Buffer.from("data"),
        ),
      ).rejects.toMatchObject({ status: 503 });
      expect(await readdir(dir)).toEqual([]);
    },
  );
  it("stores immutable images atomically and reads them after a new store instance", async () => {
    const dir = await directory();
    const store = createLocalWebsiteMediaStore(dir, env);
    const data = Buffer.from(randomUUID());
    expect(await store.read(key)).toBeNull();
    expect(await store.write(key, data)).toBe(true);
    expect(await store.write(key, data)).toBe(false);
    expect(await createLocalWebsiteMediaStore(dir, env).read(key)).toEqual(
      data,
    );
    expect(
      await readdir(path.join(dir, ".local/website-media/uploads/1/2")),
    ).toEqual([`${"a".repeat(64)}.webp`]);
    await store.remove(key);
    expect(await store.read(key)).toBeNull();
  });
  it("rejects path traversal and symlink directories before writing outside the root", async () => {
    const dir = await directory();
    const store = createLocalWebsiteMediaStore(dir, env);
    for (const bad of [
      "../../outside.webp",
      "/tmp/file.webp",
      "uploads/1/2/../../outside.webp",
      "uploads/1/2/file.svg",
    ]) {
      await expect(store.write(bad, Buffer.from("x"))).rejects.toMatchObject({
        status: 404,
      });
    }
    const outside = path.join(dir, "outside");
    await mkdir(outside);
    await mkdir(path.join(dir, ".local/website-media"), { recursive: true });
    await symlink(outside, path.join(dir, ".local/website-media/uploads"));
    await expect(store.write(key, Buffer.from("x"))).rejects.toMatchObject({
      code: "invalid-media-directory",
    });
    expect(await readdir(outside)).toEqual([]);
  });
  it("never follows a symlink stored under an otherwise valid image key", async () => {
    const dir = await directory();
    const store = createLocalWebsiteMediaStore(dir, env);
    await store.write(key, Buffer.from("image"));
    await store.remove(key);
    const secret = path.join(dir, "secret");
    await mkdir(secret);
    await symlink(secret, path.join(dir, ".local/website-media", key));
    expect(await store.read(key)).toBeNull();
    await expect(store.write(key, Buffer.from("x"))).rejects.toMatchObject({
      code: "invalid-media-file",
    });
  });
});
