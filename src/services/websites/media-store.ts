import { addAbortSignal, Readable } from "node:stream";
import { GetObjectCommand, PutObjectCommand, S3 } from "@aws-sdk/client-s3";
import { WEBSITE_UPLOAD_LIMITS } from "@/lib/websites/media-uploads";
import { agencyLogoBucket } from "@/services/agency-logo-storage";
import { resolveWebsitePilot } from "./pilot";
import { WebsiteError } from "./errors";
import {
  createLocalWebsiteMediaStore,
  websiteLocalUploadsEnabled,
} from "./local-media-store";

type WebsiteMediaStore = {
  write(key: string, data: Buffer): Promise<unknown>;
  read(key: string): Promise<Buffer | null>;
};

type WebsiteMediaStorage = {
  prefix: string;
  open(): WebsiteMediaStore;
};

const storageUnavailable = () =>
  new WebsiteError(
    503,
    "media-storage-unavailable",
    "No pudimos acceder al almacenamiento de imágenes. Intentá nuevamente.",
  );

const requestTimeout = 8000;

export function websiteMediaStorage(
  env: NodeJS.ProcessEnv = process.env,
): WebsiteMediaStorage | null {
  // The lab never falls through to Spaces, even if its DB guard fails.
  if (env.OFISTUR_WEBSITES_LOCAL_BUILD === "1") {
    if (!websiteLocalUploadsEnabled(env)) return null;
    return {
      prefix: "uploads",
      open: () => createLocalWebsiteMediaStore(process.cwd(), env),
    };
  }

  // Share the logo Space only in the verified production pilot. An explicitly
  // empty override still disables the adapter. The lab always returned above.
  const bucket =
    env.OFISTUR_WEBSITES_MEDIA_BUCKET?.trim() ??
    (env.NODE_ENV === "production" && resolveWebsitePilot(env).kind === "agency"
      ? agencyLogoBucket(env).trim()
      : undefined);
  const accessKeyId = (env.SPACES_ACCESS_KEY ?? env.SPACES_ACCES_KEY)?.trim();
  const secretAccessKey = env.SPACES_SECRET_KEY?.trim();
  const region = (env.SPACES_REGION ?? "us-east-1").trim();
  if (!bucket || !accessKeyId || !secretAccessKey || !region) return null;

  let endpoint: URL;
  try {
    endpoint = new URL(
      env.SPACES_ENDPOINT ?? "https://nyc3.digitaloceanspaces.com",
    );
  } catch {
    return null;
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(
    endpoint.hostname,
  );
  if (
    (endpoint.protocol !== "https:" &&
      !(loopback && endpoint.protocol === "http:")) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== "/" ||
    endpoint.search ||
    endpoint.hash
  )
    return null;

  return {
    prefix: "website-media/v1",
    open() {
      const client = new S3({
        endpoint: endpoint.href,
        region,
        credentials: { accessKeyId, secretAccessKey },
        forcePathStyle: true,
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
        maxAttempts: 1,
      });
      return {
        async write(key, data) {
          try {
            await client.send(
              new PutObjectCommand({
                Bucket: bucket,
                Key: key,
                Body: data,
                ContentLength: data.length,
                ContentType: "image/webp",
                ACL: "private",
              }),
              { abortSignal: AbortSignal.timeout(requestTimeout) },
            );
          } catch {
            throw storageUnavailable();
          } finally {
            client.destroy();
          }
        },
        async read(key) {
          const signal = AbortSignal.timeout(requestTimeout);
          try {
            const { Body, ContentLength } = await client.send(
              new GetObjectCommand({ Bucket: bucket, Key: key }),
              { abortSignal: signal },
            );
            if (!(Body instanceof Readable)) throw storageUnavailable();
            if (
              ContentLength !== undefined &&
              ContentLength > WEBSITE_UPLOAD_LIMITS.maxBytes
            ) {
              Body.destroy();
              throw storageUnavailable();
            }
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of addAbortSignal(signal, Body)) {
              const data = Buffer.from(chunk);
              size += data.length;
              if (size > WEBSITE_UPLOAD_LIMITS.maxBytes)
                throw storageUnavailable();
              chunks.push(data);
            }
            if (
              !size ||
              (ContentLength !== undefined && ContentLength !== size)
            )
              throw storageUnavailable();
            return Buffer.concat(chunks, size);
          } catch (error) {
            if (error instanceof Error && error.name === "NoSuchKey")
              return null;
            throw storageUnavailable();
          } finally {
            client.destroy();
          }
        },
      };
    },
  };
}
