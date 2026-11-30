// src/pages/api/credit-notes/index.ts
import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import prisma from "@/lib/prisma";
import {
  listCreditNotes,
  createCreditNote,
  creditNotePublicId,
  CreditNoteRequestError,
} from "@/services/creditNotes";
import type { CreditNoteWithItems } from "@/services/creditNotes";
import { resolveAuth } from "@/lib/auth";
import { encodePublicId } from "@/lib/publicIds";
import {
  canAccessBookingByRole,
  getBookingComponentGrants,
} from "@/lib/accessControl";
import { canAccessBookingComponent } from "@/utils/permissions";
import { requireGroupFinanceContext } from "@/lib/groups/financeShared";
import { isDateKey } from "@/lib/buenosAiresDate";
import { hasSchemaColumn } from "@/lib/schemaColumns";
import {
  invoiceOriginWhere,
  parseOperationOrigin,
} from "@/lib/operationOrigin";

export const config = { maxDuration: 60 };

/* ================= Tipos ================= */

type DecodedUser = {
  id_user?: number;
  id_agency?: number;
  role?: string;
  email?: string;
};

/* ================= Helpers de auth (mismo patrón que bookings) ================= */

async function getUserFromAuth(
  req: NextApiRequest,
): Promise<DecodedUser | null> {
  return resolveAuth(req);
}

/* ================= Utils ================= */
const first = (v?: string | string[]) =>
  Array.isArray(v) ? v[0] : (v ?? undefined);

// invoiceId puede venir como "123" o ["123"]
const querySchema = z.object({
  invoiceId: z.preprocess(
    (v) => (Array.isArray(v) ? v[0] : v),
    z.coerce.number().int().positive("invoiceId debe ser un número positivo"),
  ),
});

// bookingId puede venir como "123" o ["123"]
const bookingQuerySchema = z.object({
  bookingId: z.preprocess(
    (v) => (Array.isArray(v) ? v[0] : v),
    z.coerce.number().int().positive("bookingId debe ser un número positivo"),
  ),
});

const bodySchema = z.object({
  idempotencyKey: z.string().trim().min(16).max(100).optional(),
  invoiceId: z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .refine((n) => Number.isInteger(n) && n > 0, "invoiceId inválido"),
  tipoNota: z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .refine((n) => n === 3 || n === 8, "tipoNota debe ser 3 o 8"),
  exchangeRate: z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => (v == null ? undefined : Number(v)))
    .refine((n) => n == null || (Number.isFinite(n) && n > 0), {
      message: "exchangeRate debe ser un número positivo",
    }),
  manualTotals: z
    .object({
      total: z.number().nonnegative().optional(),
      base21: z.number().nonnegative().optional(),
      iva21: z.number().nonnegative().optional(),
      base10_5: z.number().nonnegative().optional(),
      iva10_5: z.number().nonnegative().optional(),
      exempt: z.number().nonnegative().optional(),
    })
    .optional(),
  invoiceDate: z
    .string()
    .refine(isDateKey, "Fecha inválida (YYYY-MM-DD)")
    .optional(),
});

async function issueCreditNote(
  res: NextApiResponse,
  data: z.infer<typeof bodySchema>,
  scope: { agencyId: number; groupId?: number },
) {
  const { tipoNota, ...request } = data;
  try {
    const [attemptsReady, publicIdReady] = await Promise.all([
      hasSchemaColumn("CreditNoteIssuanceAttempt", "prepared_payload"),
      hasSchemaColumn("CreditNote", "public_id"),
    ]);
    if (!attemptsReady || !publicIdReady) {
      throw new CreditNoteRequestError(
        "La recuperación de notas de crédito requiere las migraciones fiscales pendientes.",
        503,
        "CREDIT_NOTE_SCHEMA_NOT_READY",
      );
    }
    const { items, ...creditNote } = await createCreditNote(
      { ...request, tipoNota: tipoNota as 3 | 8 },
      scope,
    );
    const public_id = creditNotePublicId(creditNote);
    return res
      .status(201)
      .json({ success: true, creditNote: { ...creditNote, public_id }, items });
  } catch (error) {
    if (error instanceof CreditNoteRequestError) {
      return res.status(error.status).json({
        success: false,
        message: error.message,
        code: error.code,
        canStartAgain: error.canStartAgain,
      });
    }
    console.error(
      "[credit-notes][POST]",
      error instanceof Error ? error.message : error,
    );
    return res.status(500).json({
      success: false,
      message: "No se pudo completar la nota de crédito.",
    });
  }
}

function invalidBody(res: NextApiResponse, error: z.ZodError) {
  return res.status(400).json({
    success: false,
    message: error.errors.map((issue) => issue.message).join(", "),
    code: "CREDIT_NOTE_BODY_INVALID",
    canStartAgain: true,
  });
}

export async function handleGroupCreditNoteCreation(
  req: NextApiRequest,
  res: NextApiResponse,
  scope: { agencyId: number; groupId: number },
) {
  const body = bodySchema.safeParse(req.body);
  if (!body.success) return invalidBody(res, body.error);
  return issueCreditNote(res, body.data, scope);
}

/* ================= Handler ================= */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  /* ---------- GET ---------- */
  if (req.method === "GET") {
    try {
      const auth = await getUserFromAuth(req);
      if (!auth?.id_user || !auth.id_agency) {
        return res
          .status(401)
          .json({ success: false, message: "No autenticado" });
      }
      const bookingGrants = await getBookingComponentGrants(
        auth.id_agency,
        auth.id_user,
      );
      const canBilling = canAccessBookingComponent(
        auth.role,
        bookingGrants,
        "billing",
      );
      const authUser = auth as DecodedUser;

      // rango de fechas (opcional)
      const fromStr = first(req.query.from as string | string[] | undefined);
      const toStr = first(req.query.to as string | string[] | undefined);

      if (fromStr && toStr) {
        if (!canBilling) {
          return res
            .status(403)
            .json({ success: false, message: "Sin permisos" });
        }
        const fromInt = parseInt(fromStr.replace(/-/g, ""), 10);
        const toInt = parseInt(toStr.replace(/-/g, ""), 10);

        const origin = parseOperationOrigin(req.query.origin);
        if (!origin)
          return res
            .status(400)
            .json({ success: false, message: "Origen inválido" });
        const creditNotes = await prisma.creditNote.findMany({
          where: {
            AND: [
              {
                payloadAfip: {
                  path: ["CbteFch"], // AAAAMMDD numérico almacenado en JSON
                  gte: fromInt,
                  lte: toInt,
                },
              },
              // Solo NC de facturas cuya reserva es de la agencia del usuario
              { invoice: invoiceOriginWhere(auth.id_agency, origin) },
            ],
          },
          include: {
            items: true,
            invoice: {
              include: {
                travelGroup: {
                  select: {
                    id_travel_group: true,
                    agency_travel_group_id: true,
                    name: true,
                  },
                },
                booking: { include: { titular: true } },
                client: {
                  select: {
                    address: true,
                    locality: true,
                    postal_code: true,
                  },
                },
              },
            },
          },
        });

        const normalized = creditNotes.map((note) => {
          const booking = note.invoice?.booking;
          const bookingPublicId =
            booking?.agency_booking_id != null
              ? encodePublicId({
                  t: "booking",
                  a: booking.id_agency,
                  i: booking.agency_booking_id,
                })
              : null;

          return {
            ...note,
            public_id: creditNotePublicId(note),
            invoice: note.invoice
              ? {
                  ...note.invoice,
                  booking: booking
                    ? { ...booking, public_id: bookingPublicId }
                    : booking,
                }
              : note.invoice,
          };
        });

        return res.status(200).json({ success: true, creditNotes: normalized });
      }

      const bookingIdParam = req.query.bookingId;
      if (bookingIdParam !== undefined) {
        const parsedB = bookingQuerySchema.safeParse({
          bookingId: bookingIdParam,
        });
        if (!parsedB.success) {
          return res.status(400).json({
            success: false,
            message: parsedB.error.errors.map((e) => e.message).join(", "),
          });
        }
        const bookingId = parsedB.data.bookingId;
        const booking = await prisma.booking.findFirst({
          where: { id_booking: bookingId, id_agency: auth.id_agency },
          select: { id_booking: true, id_user: true, id_agency: true },
        });
        if (!booking) {
          return res.status(403).json({
            success: false,
            message: "La reserva no pertenece a tu agencia.",
          });
        }
        const canReadByRole = await canAccessBookingByRole(authUser, booking);
        if (!canBilling && !canReadByRole) {
          return res
            .status(403)
            .json({ success: false, message: "Sin permisos" });
        }

        const creditNotes = await prisma.creditNote.findMany({
          where: {
            id_agency: auth.id_agency,
            invoice: { bookingId_booking: bookingId },
          },
          include: { items: true },
        });
        const normalized = creditNotes.map((note) => ({
          ...note,
          public_id: creditNotePublicId(note),
        }));
        return res.status(200).json({ success: true, creditNotes: normalized });
      }

      // por invoiceId
      const parsedQ = querySchema.safeParse({ invoiceId: req.query.invoiceId });
      if (!parsedQ.success) {
        return res.status(400).json({
          success: false,
          message: parsedQ.error.errors.map((e) => e.message).join(", "),
        });
      }
      const invoiceId = parsedQ.data.invoiceId; // number garantizado

      // validar pertenencia de la factura a la agencia
      const belongs = await prisma.invoice.findFirst({
        where: {
          id_invoice: invoiceId,
          id_agency: auth.id_agency,
        },
        select: {
          id_invoice: true,
          booking: { select: { id_user: true, id_agency: true } },
        },
      });
      if (!belongs) {
        return res.status(403).json({
          success: false,
          message: "La factura no pertenece a tu agencia.",
        });
      }
      const canReadByRole = await canAccessBookingByRole(
        auth,
        belongs.booking ?? { id_user: 0, id_agency: 0 },
      );
      if (!canBilling && !canReadByRole) {
        return res
          .status(403)
          .json({ success: false, message: "Sin permisos" });
      }

      const creditNotes: CreditNoteWithItems[] =
        await listCreditNotes(invoiceId);
      const normalized = creditNotes.map((note) => ({
        ...note,
        public_id: creditNotePublicId(note),
      }));
      return res.status(200).json({ success: true, creditNotes: normalized });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Error interno";
      console.error("[credit-notes][GET]", msg);
      return res.status(500).json({ success: false, message: msg });
    }
  }

  if (req.method === "POST") {
    const body = bodySchema.safeParse(req.body);
    if (!body.success) return invalidBody(res, body.error);

    try {
      const auth = await getUserFromAuth(req);
      if (!auth?.id_user || !auth.id_agency) {
        return res
          .status(401)
          .json({ success: false, message: "No autenticado" });
      }
      const bookingGrants = await getBookingComponentGrants(
        auth.id_agency,
        auth.id_user,
      );
      if (!canAccessBookingComponent(auth.role, bookingGrants, "billing")) {
        return res
          .status(403)
          .json({ success: false, message: "Sin permisos" });
      }

      const invoice = await prisma.invoice.findFirst({
        where: { id_invoice: body.data.invoiceId, id_agency: auth.id_agency },
        select: { travel_group_id: true },
      });
      if (!invoice) {
        return res.status(403).json({
          success: false,
          message: "La factura no pertenece a tu agencia.",
        });
      }
      if (invoice.travel_group_id != null) {
        const ctx = await requireGroupFinanceContext(req, res, {
          operation: "billing",
          write: true,
          groupId: invoice.travel_group_id,
        });
        if (!ctx) return;
        return issueCreditNote(res, body.data, {
          agencyId: ctx.auth.id_agency,
          groupId: ctx.group.id_travel_group,
        });
      }
      return issueCreditNote(res, body.data, { agencyId: auth.id_agency });
    } catch (error) {
      console.error(
        "[credit-notes][POST]",
        error instanceof Error ? error.message : error,
      );
      return res.status(500).json({
        success: false,
        message: "No se pudo completar la nota de crédito.",
      });
    }
  }

  res.setHeader("Allow", ["GET", "POST"]);
  return res
    .status(405)
    .json({ success: false, message: "Método no permitido" });
}
