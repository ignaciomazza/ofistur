import type { NextApiRequest, NextApiResponse } from "next";
import prisma from "@/lib/prisma";
import { creditNotePublicId } from "@/services/creditNotes";
import {
  requireGroupFinanceContext,
  parseOptionalPositiveInt,
  parseScopeFilter,
} from "@/lib/groups/financeShared";
import { groupApiError } from "@/lib/groups/apiErrors";
import { handleGroupCreditNoteCreation } from "@/pages/api/credit-notes";

export const config = { maxDuration: 60 };
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", ["GET", "POST"]);
    return res.status(405).end();
  }
  const ctx = await requireGroupFinanceContext(req, res, {
    operation: "billing",
    write: req.method === "POST",
  });
  if (!ctx) return;
  if (req.method === "GET") {
    const passengerId = parseOptionalPositiveInt(req.query.passengerId);
    const scope = parseScopeFilter(req.query.scope);
    if (!scope)
      return groupApiError(res, 400, "El contexto financiero es inválido.", {
        code: "GROUP_FINANCE_SCOPE_INVALID",
      });
    const notes = await prisma.creditNote.findMany({
      where: {
        id_agency: ctx.auth.id_agency,
        invoice: {
          travel_group_id: ctx.group.id_travel_group,
          ...(passengerId ? { travel_group_passenger_id: passengerId } : {}),
          ...(scope.departureId === undefined
            ? {}
            : {
                groupPassenger: {
                  travel_group_departure_id: scope.departureId,
                },
              }),
        },
      },
      include: { items: true },
      orderBy: { issue_date: "desc" },
    });
    return res.status(200).json({
      success: true,
      creditNotes: notes.map((note) => ({
        ...note,
        public_id: creditNotePublicId(note),
      })),
    });
  }
  return handleGroupCreditNoteCreation(req, res, {
    agencyId: ctx.auth.id_agency,
    groupId: ctx.group.id_travel_group,
  });
}
