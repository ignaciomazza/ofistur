import type { NextApiRequest, NextApiResponse } from "next";
import { resolveAuth } from "@/lib/auth";
import { getFinanceSectionGrants } from "@/lib/accessControl";
import { canAccessFinanceSection } from "@/utils/permissions";
import { ensurePlanFeatureAccess } from "@/lib/planAccess.server";
import { isDateKey } from "@/lib/buenosAiresDate";
import prisma from "@/lib/prisma";
import { loadGroupFinancialReport } from "@/services/groups/financialReport";
import { isGroupFinanceRequestError } from "@/lib/groups/groupFinanceMutationGuards";

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end();
  }
  const auth = await resolveAuth(req);
  if (!auth) return res.status(401).json({ error: "No autenticado" });
  const context = first(req.query.context);
  if (
    context !== "balances" &&
    context !== "earnings" &&
    context !== "operators_insights"
  )
    return res.status(400).json({ error: "Reporte inválido" });
  const [plan, grants] = await Promise.all([
    ensurePlanFeatureAccess(auth.id_agency, context),
    getFinanceSectionGrants(auth.id_agency, auth.id_user),
  ]);
  if (!plan.allowed || !canAccessFinanceSection(auth.role, grants, context))
    return res.status(403).json({ error: "Sin permisos para este reporte" });
  for (const key of ["operatorId", "userId", "cursor", "take"]) {
    const value = first(req.query[key]);
    if (value && (!Number.isSafeInteger(Number(value)) || Number(value) <= 0))
      return res.status(400).json({ error: `Filtro ${key} inválido` });
  }
  const percentage = first(req.query.minPaidPct);
  if (percentage && !Number.isFinite(Number(percentage)))
    return res.status(400).json({ error: "Porcentaje de cobro inválido" });
  if (
    (req.query.creationFrom || req.query.creationTo) &&
    (req.query.from || req.query.to)
  )
    return res
      .status(400)
      .json({
        error: "Elegí un único filtro de fechas para el reporte grupal",
      });
  const from = first(req.query.creationFrom) || first(req.query.from) || "";
  const to = first(req.query.creationTo) || first(req.query.to) || "";
  if (
    (from && !isDateKey(from)) ||
    (to && !isDateKey(to)) ||
    (from && to && from > to)
  )
    return res.status(400).json({ error: "Rango de fechas inválido" });
  if (
    [
      "clientStatus",
      "operatorStatus",
      "paymentMethodId",
      "accountId",
      "teamId",
    ].some((key) => {
      const value = first(req.query[key]);
      return value && value !== "Todas";
    })
  )
    return res.status(409).json({
      error:
        "Para combinar Grupales, quitá los filtros de estado, cuenta, medio de pago o equipo. Esos filtros dependen de atribuciones que todavía no están definidas para Grupales.",
    });
  const operatorId = Number(first(req.query.operatorId)) || null;
  if (
    context === "operators_insights" &&
    (!operatorId ||
      !(await prisma.operator.findFirst({
        where: { id_agency: auth.id_agency, id_operator: operatorId },
        select: { id_operator: true },
      })))
  )
    return res.status(404).json({ error: "Seleccioná un operador válido" });
  const mode = first(req.query.dateMode) || first(req.query.dateField);
  const dateMode =
    req.query.creationFrom || req.query.creationTo || mode === "creation"
      ? "creation"
      : "travel";
  const paidPct = Number(first(req.query.minPaidPct)) || 0;
  try {
    const result = await loadGroupFinancialReport({
      agencyId: auth.id_agency,
      context,
      combined: req.query.origin === "all",
      from,
      to,
      dateMode,
      q: first(req.query.q) || "",
      ownerId: Number(first(req.query.userId)) || null,
      operatorId,
      minPaidPct: Math.max(0, paidPct > 1 ? paidPct / 100 : paidPct),
      cursor: Number(first(req.query.cursor)) || null,
      take: Math.min(100, Math.max(1, Number(first(req.query.take)) || 100)),
    });
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json(result);
  } catch (error) {
    if (isGroupFinanceRequestError(error))
      return res
        .status(error.status)
        .json({ error: error.message, code: error.code });
    console.error("[groups/finance-report]", error);
    return res
      .status(500)
      .json({ error: "No se pudo cargar el reporte grupal" });
  }
}
