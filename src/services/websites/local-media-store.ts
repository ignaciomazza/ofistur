import path from "node:path";
import { constants } from "node:fs";
import {
  mkdir,
  realpath,
  lstat,
  open,
  writeFile,
  rename,
  unlink,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  WEBSITE_UPLOAD_LIMITS,
  WEBSITE_UPLOAD_UNAVAILABLE_MESSAGE,
} from "@/lib/websites/media-uploads";
import { WebsiteError } from "./errors";

type Environment = Record<string, string | undefined>;
export function websiteLocalUploadsEnabled(
  env: Environment = process.env,
): boolean {
  if (env.OFISTUR_WEBSITES_LOCAL_BUILD !== "1") return false;
  try {
    const url = new URL(env.DATABASE_URL ?? "");
    return (
      url.protocol === "postgresql:" &&
      url.hostname === "127.0.0.1" &&
      url.port === "5432" &&
      url.pathname === (env.OFISTUR_WEBSITES_ISOLATED_LAB === "1"
        ? "/ofistur_websites_test_local"
        : "/ofistur_websites_local") &&
      (!env.PRISMA_USE_DIRECT_IN_DEV ||
        env.PRISMA_USE_DIRECT_IN_DEV === "false") &&
      [env.DIRECT_URL, env.SHADOW_DATABASE_URL].every(
        (value) => !value || value === env.DATABASE_URL,
      )
    );
  } catch {
    return false;
  }
}

export function createLocalWebsiteMediaStore(
  projectRoot = process.cwd(),
  env: Environment = process.env,
) {
  const root = path.resolve(projectRoot, ".local", env.OFISTUR_WEBSITES_ISOLATED_LAB === "1"
    ? "website-media-isolated"
    : "website-media");
  const ensureLocal = () => {
    if (!websiteLocalUploadsEnabled(env))
      throw new WebsiteError(
        503,
        "local-uploads-disabled",
        WEBSITE_UPLOAD_UNAVAILABLE_MESSAGE,
      );
  };
  const locate = async (key: string, create = false) => {
    ensureLocal();
    if (!/^uploads\/[1-9]\d*\/[1-9]\d*\/[a-f0-9]{64}\.webp$/.test(key))
      throw new WebsiteError(
        404,
        "media-not-found",
        "No encontramos la imagen.",
      );
    const base = path.resolve(projectRoot);
    if ((await realpath(base)) !== base)
      throw new WebsiteError(
        503,
        "invalid-media-directory",
        "No se pudo acceder a la carpeta local de imágenes.",
      );
    const filename = path.join(root, key);
    let directory = base;
    for (const part of path
      .relative(base, path.dirname(filename))
      .split(path.sep)) {
      directory = path.join(directory, part);
      try {
        await lstat(directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        if (!create) return null;
        await mkdir(directory, { mode: 0o700 }).catch((error) => {
          if (error.code !== "EEXIST") throw error;
        });
      }
      if (
        (await realpath(directory)) !== directory ||
        !(await lstat(directory)).isDirectory()
      )
        throw new WebsiteError(
          503,
          "invalid-media-directory",
          "No se pudo acceder a la carpeta local de imágenes.",
        );
    }
    return filename;
  };
  return {
    async write(key: string, data: Buffer) {
      const filename = (await locate(key, true))!;
      let created = true;
      try {
        const stat = await lstat(filename);
        if (!stat.isFile() || stat.isSymbolicLink())
          throw new WebsiteError(
            503,
            "invalid-media-file",
            "No se pudo guardar la imagen.",
          );
        created = false;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const temporary = path.join(
        path.dirname(filename),
        `.upload-${randomUUID()}`,
      );
      try {
        await writeFile(temporary, data, { flag: "wx", mode: 0o600 });
        await rename(temporary, filename);
      } finally {
        await unlink(temporary).catch((error) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
      return created;
    },
    async read(key: string) {
      const filename = await locate(key);
      if (!filename) return null;
      try {
        const file = await open(
          filename,
          constants.O_RDONLY | constants.O_NOFOLLOW,
        );
        try {
          const stat = await file.stat();
          if (!stat.isFile() || stat.size > WEBSITE_UPLOAD_LIMITS.maxBytes)
            return null;
          return await file.readFile();
        } finally {
          await file.close();
        }
      } catch (error) {
        if (
          ["ENOENT", "ELOOP"].includes(
            (error as NodeJS.ErrnoException).code ?? "",
          )
        )
          return null;
        throw error;
      }
    },
    async remove(key: string) {
      const filename = await locate(key);
      if (!filename) return;
      await unlink(filename).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    },
  };
}
