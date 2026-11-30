import { normalizeRole } from "@/utils/permissions";

export const ASSIGNABLE_USER_ROLES = new Set([
  "desarrollador",
  "gerente",
  "lider",
  "vendedor",
  "administrativo",
  "marketing",
]);

export function canAssignUserRole(
  actorRole: string,
  requestedRole: string,
): boolean {
  const actor = normalizeRole(actorRole);
  const requested = normalizeRole(requestedRole);
  if (!ASSIGNABLE_USER_ROLES.has(requested)) return false;
  if (actor === "desarrollador") return true;
  return actor === "gerente" && requested !== "desarrollador";
}

export function canManageUserAccount(
  actorRole: string,
  targetRole: string,
): boolean {
  return (
    normalizeRole(targetRole) !== "desarrollador" ||
    normalizeRole(actorRole) === "desarrollador"
  );
}
