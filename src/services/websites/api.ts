import type { NextApiRequest, NextApiResponse } from "next";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { WebsiteError } from "./errors";

export function websiteApiError(res: NextApiResponse, error: unknown) {
  if (error instanceof WebsiteError)
    return res
      .status(error.status)
      .json({ error: error.message, code: error.code, details: error.details });
  if (error instanceof ZodError)
    return res.status(422).json({
      error: "Revisá los datos del sitio.",
      code: "invalid-document",
      details: error.issues.slice(0, 12).map((i) => i.message),
    });
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    ["P2021", "P2022"].includes(error.code)
  )
    return res.status(503).json({
      error: "El módulo todavía no está disponible. Contactá al administrador.",
      code: "schema-unavailable",
    });
  console.error(
    "[websites]",
    error instanceof Error ? error.name : "Unknown error",
  );
  return res.status(500).json({
    error: "No se pudo completar la operación. Intentá nuevamente.",
    code: "internal-error",
  });
}

export function requireWebsiteSameOrigin(req: NextApiRequest) {
  const origin = req.headers.origin;
  if (req.headers["sec-fetch-site"] === "cross-site")
    throw new WebsiteError(
      403,
      "invalid-origin",
      "La solicitud debe iniciarse desde Ofistur.",
    );
  if (origin) {
    let host: string;
    try {
      host = new URL(origin).host;
    } catch {
      throw new WebsiteError(403, "invalid-origin", "El origen no es válido.");
    }
    if (host !== req.headers.host)
      throw new WebsiteError(
        403,
        "invalid-origin",
        "La solicitud debe iniciarse desde Ofistur.",
      );
  }
}
