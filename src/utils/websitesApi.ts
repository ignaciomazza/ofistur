import type { WebsiteState } from "@/types/websites";

export class WebsiteRequestError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

async function readWebsiteResponse(response: Response) {
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const details = Array.isArray(data?.details)
      ? data.details
          .filter((item: unknown) => typeof item === "string")
          .slice(0, 5)
          .join(" ")
      : "";
    throw new WebsiteRequestError(
      `${data?.error || "No se pudo completar la operación."}${details ? ` ${details}` : ""}`,
      response.status,
      typeof data?.code === "string" ? data.code : undefined,
    );
  }
  if (!data || typeof data !== "object")
    throw new WebsiteRequestError(
      "La respuesta del servidor no es válida. Intentá nuevamente; tus cambios siguen en el editor.",
      502,
      "invalid-response",
    );
  return data;
}
async function websiteFetch(path: string, options: RequestInit) {
  try {
    return await fetch(path, options);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new WebsiteRequestError(
      "No pudimos conectar con Ofistur. Revisá la conexión e intentá nuevamente; tus cambios siguen en el editor.",
      0,
      "network-error",
    );
  }
}

export async function websitesRequest<T>(
  path: string,
  body?: unknown,
  method = "POST",
  signal?: AbortSignal,
): Promise<T> {
  const response = await websiteFetch(path, {
    method: body === undefined ? "GET" : method,
    credentials: "include",
    cache: "no-store",
    signal,
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  return (await readWebsiteResponse(response)) as T;
}

export async function loadWebsite(signal?: AbortSignal) {
  return (
    await websitesRequest<{ website: WebsiteState | null }>(
      "/api/websites",
      undefined,
      "GET",
      signal,
    )
  ).website;
}

export async function uploadWebsiteImage(file: File, signal?: AbortSignal) {
  const response = await websiteFetch("/api/websites/media/upload", {
    method: "POST",
    credentials: "include",
    signal,
    headers: {
      "Content-Type": file.type,
      "X-Website-File-Name": encodeURIComponent(file.name),
    },
    body: file,
  });
  const data = await readWebsiteResponse(response);
  return data as {
    media: import("@/types/websites").WebsiteMedia;
    reused: boolean;
  };
}
