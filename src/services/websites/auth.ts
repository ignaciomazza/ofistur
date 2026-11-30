import type { NextApiRequest } from "next";
import { resolveAuth, type AuthContext } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { normalizeRole } from "@/utils/permissions";
import { WebsiteError } from "./errors";
import { isWebsiteAgencyEnabled } from "./pilot";

export function canEditWebsite(role: string) {
  return ["gerente", "administrativo", "desarrollador"].includes(
    normalizeRole(role),
  );
}
export function canPublishWebsite(role: string) {
  return ["gerente", "desarrollador"].includes(normalizeRole(role));
}

export function canUseWebsite(auth: AuthContext): boolean {
  return isWebsiteAgencyEnabled(auth.id_agency) && canEditWebsite(auth.role);
}

export async function requireWebsiteAuth(
  req: NextApiRequest,
): Promise<AuthContext> {
  const auth = await resolveAuth(req);
  if (!auth)
    throw new WebsiteError(
      401,
      "unauthorized",
      "Iniciá sesión para administrar tu web.",
    );
  // Recheck current agency membership and role before granting editor access.
  const user = await prisma.user.findFirst({
    where: { id_user: auth.id_user, id_agency: auth.id_agency },
    select: { role: true },
  });
  if (!user)
    throw new WebsiteError(
      401,
      "unauthorized",
      "La sesión ya no está disponible.",
    );
  const role = normalizeRole(user.role);
  if (!isWebsiteAgencyEnabled(auth.id_agency))
    throw new WebsiteError(
      403,
      "website-pilot-unavailable",
      "Mi web todavía no está disponible para esta agencia.",
    );
  if (!canEditWebsite(role))
    throw new WebsiteError(
      403,
      "forbidden",
      "No tenés permisos para administrar la web.",
    );
  return { ...auth, role };
}

export function requireWebsitePublisher(auth: AuthContext) {
  if (!canPublishWebsite(auth.role))
    throw new WebsiteError(
      403,
      "forbidden",
      "La publicación requiere un gerente o desarrollador.",
    );
}
