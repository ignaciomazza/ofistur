import type { NextApiRequest, NextApiResponse } from "next";
import { Prisma } from "@prisma/client";
import {
  canWriteGroups,
  parseGroupWhereInput,
  parsePositiveInt,
  requireAuth,
} from "@/lib/groups/apiShared";
import { groupApiError } from "@/lib/groups/apiErrors";
import prisma from "@/lib/prisma";
import { getGroupFinancePermissions } from "@/lib/groups/financePermissions.server";
import type { GroupFinancePermissions } from "@/lib/groups/financePermissions";
import {
  parseDateInputInBuenosAires,
  toDateKeyInBuenosAiresLegacySafe,
} from "@/lib/buenosAiresDate";
export { normalizeCurrencyCode, toAmountNumber } from "@/lib/groups/currency";

export type GroupFinanceContext = {
  permissions: GroupFinancePermissions;
  auth: Awaited<ReturnType<typeof requireAuth>> extends infer T
    ? T extends null
      ? never
      : T
    : never;
  group: {
    id_travel_group: number;
    id_agency: number;
    status: string;
    name: string;
  };
};

export async function requireGroupFinanceContext(
  req: NextApiRequest,
  res: NextApiResponse,
  opts: {
    write?: boolean;
    groupId?: number;
    operation?: "permissions" | "context" | "receipts" | "billing" | "operator_payments" | "payment_plans" | "summary";
  } = {},
): Promise<GroupFinanceContext | null> {
  const auth = await requireAuth(req, res);
  if (!auth) return null;
  if (opts.write && !canWriteGroups(auth.role)) {
    groupApiError(
      res,
      403,
      "No tenés permisos para editar finanzas de la grupal.",
      {
        code: "GROUP_FINANCE_FORBIDDEN",
        solution: "Solicitá permisos de edición de grupales.",
      },
    );
    return null;
  }

  const rawGroupId = opts.groupId ?? (Array.isArray(req.query.id) ? req.query.id[0] : req.query.id);
  if (!rawGroupId) {
    groupApiError(res, 400, "El identificador de la grupal es inválido.", {
      code: "GROUP_ID_INVALID",
      solution: "Abrí nuevamente la grupal desde el listado.",
    });
    return null;
  }

  const groupWhere = parseGroupWhereInput(String(rawGroupId), auth.id_agency);
  if (!groupWhere) {
    groupApiError(res, 404, "No encontramos la grupal solicitada.", {
      code: "GROUP_NOT_FOUND",
      solution: "Verificá que pertenezca a tu agencia.",
    });
    return null;
  }

  const group = await prisma.travelGroup.findFirst({
    where: groupWhere,
    select: {
      id_travel_group: true,
      id_agency: true,
      status: true,
      name: true,
    },
  });
  if (!group) {
    groupApiError(res, 404, "No encontramos la grupal solicitada.", {
      code: "GROUP_NOT_FOUND",
      solution: "Verificá que pertenezca a tu agencia.",
    });
    return null;
  }

  const permissions = await getGroupFinancePermissions(auth);
  const operation = opts.operation ?? "context";
  const allowed = operation === "permissions" || (
    operation === "receipts" ? (opts.write ? permissions.receipts : permissions.receiptsRead)
    : operation === "billing" ? permissions.billing
    : operation === "operator_payments" ? permissions.operatorPayments
    : operation === "payment_plans" ? permissions.paymentPlans
    : operation === "summary" ? permissions.summary
    : permissions.receiptsRead || permissions.billing || permissions.operatorPayments || permissions.paymentPlans
  );
  if (!allowed) {
    groupApiError(res, 403, "No tenés permisos para esta operación financiera.", {
      code: "GROUP_FINANCE_FORBIDDEN",
      solution: "Solicitá el permiso correspondiente en la configuración de finanzas o reservas.",
    });
    return null;
  }

  return { auth, group, permissions };
}

export type ScopeFilter = {
  departureId: number | null | undefined;
  key: string | undefined;
};

export function parseScopeFilter(rawScope: unknown): ScopeFilter | null {
  if (rawScope === undefined || rawScope === null || rawScope === "") {
    return { departureId: undefined, key: undefined };
  }
  const scope = String(rawScope).trim();
  if (!scope) return { departureId: undefined, key: undefined };
  if (scope === "group") return { departureId: null, key: "group" };
  const departureMatch = scope.match(/^departure:(\d+)$/);
  if (departureMatch) {
    const parsed = Number(departureMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) {
      return { departureId: parsed, key: scope };
    }
    return null;
  }
  const numeric = parsePositiveInt(scope);
  if (numeric) return { departureId: numeric, key: `departure:${numeric}` };
  return null;
}

export function parseOptionalPositiveInt(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  return parsePositiveInt(raw);
}

export function parseDateInput(raw: unknown): Date | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  return parseDateInputInBuenosAires(raw);
}

export function toDecimal(value: number | string): Prisma.Decimal {
  const parsed =
    typeof value === "number" ? value : Number(String(value).replace(",", "."));
  return new Prisma.Decimal(Number.isFinite(parsed) ? parsed : 0);
}

export function isoDateKey(value: Date): string {
  return toDateKeyInBuenosAiresLegacySafe(value) ?? "";
}

export function deriveClientPaymentStatus(
  persistedStatus: string,
  dueDate: Date,
): {
  derivedStatus: "PENDIENTE" | "PAGADA" | "CANCELADA" | "VENCIDA";
  isOverdue: boolean;
} {
  const normalized = String(persistedStatus || "")
    .trim()
    .toUpperCase();
  if (normalized === "PAGADA") {
    return { derivedStatus: "PAGADA", isOverdue: false };
  }
  if (normalized === "CANCELADA") {
    return { derivedStatus: "CANCELADA", isOverdue: false };
  }
  const overdue = isoDateKey(dueDate) < isoDateKey(new Date());
  return {
    derivedStatus: overdue ? "VENCIDA" : "PENDIENTE",
    isOverdue: overdue,
  };
}

export function isMissingGroupFinanceTableError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code !== "P2010") return false;

  const meta = error.meta as { code?: unknown; message?: unknown } | undefined;
  const queryCode =
    typeof meta?.code === "string" ? meta.code.toUpperCase() : "";
  if (queryCode === "42P01") return true;

  const message = `${meta?.message ?? ""} ${error.message ?? ""}`.toLowerCase();
  return message.includes("relation") && message.includes("does not exist");
}
