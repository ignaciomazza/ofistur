// src/pages/api/auth/session.ts
import { NextApiRequest, NextApiResponse } from "next";
import { resolveAuth } from "@/lib/auth";
import { canUseWebsite } from "@/services/websites/auth";

function getTokenFromRequest(req: NextApiRequest): string | null {
  // 1) Cookie primaria
  if (req.cookies?.token) return req.cookies.token;

  // 2) Authorization: Bearer
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7);

  // 3) Otros posibles nombres de cookie (defensivo)
  const c = req.cookies || {};
  for (const k of [
    "session",
    "auth_token",
    "access_token",
    "next-auth.session-token",
  ]) {
    const v = c[k];
    if (typeof v === "string" && v) return v;
  }
  return null;
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end(`Método ${req.method} no permitido`);
  }

  const token = getTokenFromRequest(req);
  if (!token) {
    return res.status(401).json({ error: "No autenticado" });
  }

  try {
    const auth = await resolveAuth(req);
    if (!auth)
      return res
        .status(401)
        .json({ error: "Sesión inválida o usuario eliminado" });

    // Mantenemos { token } para compatibilidad con AuthContext.
    // Sumamos "claims" (opcional) por si te resulta útil en el front.
    return res.status(200).json({
      token,
      claims: {
        id_user: auth.id_user,
        id_agency: auth.id_agency,
        role: auth.role,
        email: auth.email,
        can_use_websites: canUseWebsite(auth),
      },
    });
  } catch {
    // Token inválido/expirado
    return res.status(401).json({ error: "Token inválido o expirado" });
  }
}
