import type { Prisma } from "@prisma/client";

export type OperationOrigin = "standard" | "groups" | "all";
export function parseOperationOrigin(
  raw: unknown,
  fallback: OperationOrigin = "standard",
): OperationOrigin | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value == null || value === "") return fallback;
  return value === "standard" || value === "groups" || value === "all"
    ? value
    : null;
}
export function invoiceOriginWhere(
  agencyId: number,
  origin: OperationOrigin,
): Prisma.InvoiceWhereInput {
  const standard = { booking: { id_agency: agencyId } };
  const groups = { id_agency: agencyId, travel_group_id: { not: null } };
  return origin === "standard"
    ? standard
    : origin === "groups"
      ? groups
      : { OR: [standard, groups] };
}
export const operationOriginLabel = (origin: OperationOrigin) =>
  origin === "standard"
    ? "Habituales"
    : origin === "groups"
      ? "Grupales"
      : "Total combinado";
export const cashMovementOrigin = (
  id: string,
): Exclude<OperationOrigin, "all"> =>
  id.startsWith("group_") ? "groups" : "standard";
