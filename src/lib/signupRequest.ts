import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import { agencySignupSchema } from "@/utils/signupValidation";
import {
  AgencySignupConflict,
  createAgencySignup,
  type SignupSource,
} from "@/services/users/agencySignup";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
type SignupAttempt = { count: number; resetAt: number };
const signupProcess = globalThis as typeof globalThis & {
  ofisturSignupAttempts?: Map<string, SignupAttempt>;
};
// Keep both route aliases on the same limiter even if Next bundles them separately.
const attempts = (signupProcess.ofisturSignupAttempts ??= new Map<
  string,
  SignupAttempt
>());

export function consumeSignupAttempt(key: string, now = Date.now()): number {
  for (const [address, entry] of attempts) {
    if (entry.resetAt <= now) attempts.delete(address);
  }
  const existing = attempts.get(key);
  if (existing && existing.count >= MAX_ATTEMPTS) {
    return Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  }
  if (!existing && attempts.size >= 5000) return Math.ceil(WINDOW_MS / 1000);
  attempts.set(key, {
    count: (existing?.count ?? 0) + 1,
    resetAt: existing?.resetAt ?? now + WINDOW_MS,
  });
  return 0;
}

function isSameOrigin(req: NextApiRequest): boolean {
  const origin = req.headers.origin;
  if (!origin) return req.headers["sec-fetch-site"] !== "cross-site";
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export function makeSignupHandler(source: SignupSource) {
  return async function handler(req: NextApiRequest, res: NextApiResponse) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.setHeader("Allow", ["POST"]);
      return res.status(405).json({ error: "Método no permitido." });
    }
    if (!isSameOrigin(req))
      return res.status(403).json({ error: "Solicitud no permitida." });
    if (
      req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !==
      "application/json"
    ) {
      return res
        .status(415)
        .json({ error: "Enviá los datos en formato JSON." });
    }

    const forwarded = req.headers["x-forwarded-for"];
    const address =
      (Array.isArray(forwarded) ? forwarded[0] : forwarded)
        ?.split(",")[0]
        ?.trim() ||
      req.socket?.remoteAddress ||
      "unknown";
    const retryAfter = consumeSignupAttempt(address);
    if (retryAfter) {
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        error:
          "Hubo demasiados intentos. Esperá unos minutos y volvé a probar.",
      });
    }

    try {
      const input = agencySignupSchema.parse(req.body);
      const account = await createAgencySignup(input, source);
      return res.status(201).json({ ok: true, ...account });
    } catch (error) {
      if (error instanceof z.ZodError) {
        const issue = error.issues[0];
        return res.status(400).json({
          error: issue?.message || "Revisá los datos ingresados.",
          field: issue?.path[0],
        });
      }
      if (error instanceof AgencySignupConflict) {
        return res
          .status(409)
          .json({ error: error.message, field: error.field });
      }
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "P2002"
      ) {
        return res.status(409).json({
          error:
            "Los datos ya están registrados. Iniciá sesión o contactanos para recuperar el acceso.",
        });
      }
      // Log a code only: request bodies, credentials and database diagnostics stay out of logs/responses.
      console.error("[signup] No se pudo completar el alta.", {
        code:
          error && typeof error === "object" && "code" in error
            ? error.code
            : "SIGNUP_FAILED",
      });
      return res.status(503).json({
        error: "No pudimos crear tu agencia. Volvé a intentar en unos minutos.",
      });
    }
  };
}
