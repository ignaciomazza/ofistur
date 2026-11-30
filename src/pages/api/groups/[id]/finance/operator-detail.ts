import type { NextApiRequest, NextApiResponse } from "next";
import prisma from "@/lib/prisma";
import { getFinanceSectionGrants } from "@/lib/accessControl";
import {
  getDeparturePublicId,
  getGroupPublicId,
  parseGroupWhereInput,
  requireAuth,
} from "@/lib/groups/apiShared";
import { groupApiError } from "@/lib/groups/apiErrors";
import {
  parseScopeFilter,
  requireGroupFinanceContext,
} from "@/lib/groups/financeShared";
import type { GroupOperatorDetailResponse } from "@/lib/groups/operatorDetailTypes";
import {
  isDateKey,
  toDateKeyInBuenosAiresLegacySafe,
} from "@/lib/buenosAiresDate";
import { ensurePlanFeatureAccess } from "@/lib/planAccess.server";
import {
  groupOperatorScope,
  loadGroupOperatorActivity,
} from "@/services/groups/operatorDetail";
import { parseGroupOperatorReference } from "@/services/groups/operatorServices";
import { canAccessFinanceSection } from "@/utils/permissions";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end();
  }
  res.setHeader("Cache-Control", "no-store");
  const query = req.query;
  const panel = query.context === "operators_insights";
  if (query.context !== undefined && query.context !== "group" && !panel)
    return groupApiError(res, 400, "Contexto de operadores inválido.");

  const operatorId = parseGroupOperatorReference(query.operatorId);
  if ((panel || query.operatorId !== undefined) && operatorId == null)
    return groupApiError(res, 400, "Seleccioná un operador válido.", {
      code: "GROUP_OPERATOR_ID_INVALID",
    });
  const validScope =
    query.scope === undefined ||
    (typeof query.scope === "string" &&
      /^(?:group|(?:departure:)?\d+)?$/.test(query.scope.trim()));
  const scope = validScope && parseScopeFilter(query.scope);
  if (
    !scope ||
    (scope.departureId != null &&
      !parseGroupOperatorReference(scope.departureId))
  )
    return groupApiError(res, 400, "La salida solicitada es inválida.", {
      code: "GROUP_FINANCE_SCOPE_INVALID",
    });

  const usesCreationRange =
    query.creationFrom !== undefined || query.creationTo !== undefined;
  const mode = query.dateMode ?? query.dateField;
  const from = (usesCreationRange ? query.creationFrom : query.from) ?? "";
  const to = (usesCreationRange ? query.creationTo : query.to) ?? "";
  if (
    (usesCreationRange &&
      (query.from !== undefined || query.to !== undefined)) ||
    (mode !== undefined && mode !== "creation" && mode !== "travel") ||
    typeof from !== "string" ||
    typeof to !== "string" ||
    (from && !isDateKey(from)) ||
    (to && !isDateKey(to)) ||
    (from && to && from > to)
  )
    return groupApiError(res, 400, "Rango de fechas inválido.", {
      code: "GROUP_FINANCE_DATE_RANGE_INVALID",
    });
  const dateMode =
    usesCreationRange || mode === "creation" ? "creation" : "travel";

  try {
    const groupContext = panel
      ? null
      : await requireGroupFinanceContext(req, res, {
          operation: "operator_payments",
        });
    if (!panel && !groupContext) return;
    const auth = groupContext?.auth ?? (await requireAuth(req, res));
    if (!auth) return;
    if (panel) {
      const [plan, grants] = await Promise.all([
        ensurePlanFeatureAccess(auth.id_agency, "operators_insights"),
        getFinanceSectionGrants(auth.id_agency, auth.id_user),
      ]);
      if (
        !plan.allowed ||
        !canAccessFinanceSection(auth.role, grants, "operators_insights")
      )
        return groupApiError(
          res,
          403,
          "Sin permisos para el Panel de operadores.",
          { code: "GROUP_FINANCE_FORBIDDEN" },
        );
    }
    const rawId = typeof query.id === "string" ? query.id : "";
    const groupWhere = groupContext
      ? {
          id_agency: auth.id_agency,
          id_travel_group: groupContext.group.id_travel_group,
        }
      : parseGroupWhereInput(rawId, auth.id_agency);
    const group =
      groupWhere &&
      (await prisma.travelGroup.findFirst({
        where: groupWhere,
        select: {
          id_travel_group: true,
          id_agency: true,
          agency_travel_group_id: true,
          name: true,
          status: true,
          start_date: true,
          end_date: true,
          created_at: true,
          departures: {
            where: { id_agency: auth.id_agency },
            select: {
              id_travel_group_departure: true,
              id_agency: true,
              agency_travel_group_departure_id: true,
              name: true,
              status: true,
              departure_date: true,
              return_date: true,
            },
            orderBy: [
              { departure_date: "asc" },
              { id_travel_group_departure: "asc" },
            ],
          },
        },
      }));
    if (!group)
      return groupApiError(res, 404, "No encontramos la grupal solicitada.", {
        code: "GROUP_NOT_FOUND",
      });
    if (
      scope.departureId != null &&
      !group.departures.some(
        (row) => row.id_travel_group_departure === scope.departureId,
      )
    )
      return groupApiError(
        res,
        404,
        "No encontramos esa salida en la grupal.",
        { code: "GROUP_DEPARTURE_NOT_FOUND" },
      );

    const activity = await loadGroupOperatorActivity({
      agencyId: auth.id_agency,
      groupIds: [group.id_travel_group],
      operatorId,
      includeCollected: panel || !!groupContext?.permissions.receiptsRead,
    });
    if (!activity.operatorFound)
      return groupApiError(
        res,
        404,
        "No encontramos ese operador en la agencia.",
        { code: "GROUP_OPERATOR_NOT_FOUND" },
      );
    const inScope = groupOperatorScope(group, {
      departureId: scope.departureId,
      dateMode,
      from,
      to,
    });
    return res.status(200).json({
      agencyId: auth.id_agency,
      group: {
        id: group.id_travel_group,
        number: group.agency_travel_group_id,
        publicId: getGroupPublicId(group),
        name: group.name,
        status: group.status,
        departureDate: toDateKeyInBuenosAiresLegacySafe(group.start_date),
        returnDate: toDateKeyInBuenosAiresLegacySafe(group.end_date),
      },
      scope: scope.key ?? null,
      departures: group.departures.map((row) => ({
        id: row.id_travel_group_departure,
        number: row.agency_travel_group_departure_id,
        publicId: getDeparturePublicId(row),
        name: row.name,
        status: row.status,
        departureDate: toDateKeyInBuenosAiresLegacySafe(row.departure_date),
        returnDate: toDateKeyInBuenosAiresLegacySafe(row.return_date),
      })),
      operators: activity.forGroup(group.id_travel_group, inScope),
    } satisfies GroupOperatorDetailResponse);
  } catch (error) {
    console.error("[groups/finance/operator-detail]", error);
    return groupApiError(
      res,
      500,
      "No se pudo cargar el detalle del operador.",
      { code: "GROUP_OPERATOR_DETAIL_ERROR" },
    );
  }
}
