// src/pages/api/invoices/[id].ts

import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { decodePublicId, encodePublicId } from "@/lib/publicIds";
import { resolveAuth } from "@/lib/auth";
import {
  canAccessBookingByRole,
  getBookingComponentGrants,
} from "@/lib/accessControl";
import { canAccessBookingComponent } from "@/utils/permissions";

/* ================= JWT SECRET (igual que invoices/index) ================= */

type DecodedUser = {
  id_user?: number;
  id_agency?: number;
  role?: string;
  email?: string;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

async function getUserFromAuth(
  req: NextApiRequest,
): Promise<DecodedUser | null> {
  return resolveAuth(req);
}

const patchSchema = z.object({
  description21: z.string().optional(),
  description10_5: z.string().optional(),
  descriptionNonComputable: z.string().optional(),
});

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const rawId = Array.isArray(req.query.id) ? req.query.id[0] : req.query.id;
  if (!rawId) {
    return res.status(400).json({ success: false, message: "ID inválido" });
  }
  const rawIdStr = String(rawId);
  const parsedId = Number(rawIdStr);
  const decoded =
    Number.isFinite(parsedId) && parsedId > 0 ? null : decodePublicId(rawIdStr);
  if (decoded && decoded.t !== "invoice") {
    return res.status(400).json({ success: false, message: "ID inválido" });
  }
  if (!decoded && (!Number.isFinite(parsedId) || parsedId <= 0)) {
    return res.status(400).json({ success: false, message: "ID inválido" });
  }

  const auth = await getUserFromAuth(req);
  if (!auth?.id_user || !auth.id_agency) {
    return res.status(401).json({ success: false, message: "No autenticado" });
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

  if (req.method === "GET") {
    const invoice = await prisma.invoice.findFirst({
      where: decoded
        ? { id_agency: decoded.a, agency_invoice_id: decoded.i }
        : { id_invoice: parsedId, id_agency: auth.id_agency },
      include: {
        booking: {
          include: { titular: true, agency: true },
        },
      },
    });

    if (!invoice) {
      return res
        .status(404)
        .json({ success: false, message: "Factura no encontrada" });
    }
    const canReadByRole = await canAccessBookingByRole(auth, {
      id_user: invoice.booking?.id_user ?? 0,
      id_agency: invoice.booking?.id_agency ?? 0,
    });
    if (!canBilling && !canReadByRole) {
      return res.status(403).json({ success: false, message: "Sin permisos" });
    }

    const public_id =
      invoice.agency_invoice_id != null
        ? encodePublicId({
            t: "invoice",
            a: invoice.id_agency,
            i: invoice.agency_invoice_id,
          })
        : null;
    return res.status(200).json({
      success: true,
      invoice: { ...invoice, public_id },
    });
  }

  if (req.method === "PATCH") {
    if (!canBilling) {
      return res.status(403).json({ success: false, message: "Sin permisos" });
    }
    let rawBody: unknown = req.body;
    if (typeof rawBody === "string") {
      try {
        rawBody = JSON.parse(rawBody);
      } catch {
        return res.status(400).json({
          success: false,
          message: "Body inválido (JSON esperado)",
        });
      }
    }

    const parsed = patchSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.errors.map((e) => e.message).join(", "),
      });
    }

    const { description21, description10_5, descriptionNonComputable } =
      parsed.data;
    if (
      description21 === undefined &&
      description10_5 === undefined &&
      descriptionNonComputable === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "Debe enviar al menos una descripción",
      });
    }

    if (decoded && decoded.a !== auth.id_agency) {
      return res.status(404).json({
        success: false,
        message: "Factura no encontrada",
      });
    }

    const invoice = await prisma.invoice.findFirst({
      where: decoded
        ? { id_agency: auth.id_agency, agency_invoice_id: decoded.i }
        : { id_invoice: parsedId, id_agency: auth.id_agency },
      select: {
        id_invoice: true,
        id_agency: true,
        payloadAfip: true,
        booking: { select: { id_agency: true } },
      },
    });

    if (!invoice) {
      return res
        .status(404)
        .json({ success: false, message: "Factura no encontrada" });
    }

    if (invoice.id_agency !== auth.id_agency) {
      return res.status(403).json({
        success: false,
        message: "Factura no pertenece a tu agencia.",
      });
    }

    if (!isRecord(invoice.payloadAfip)) {
      return res.status(400).json({
        success: false,
        message: "La factura no tiene datos AFIP editables.",
      });
    }

    const normalize = (value?: string) => {
      if (value === undefined) return undefined;
      const trimmed = value.trim();
      return trimmed ? [trimmed] : [];
    };

    const next21 = normalize(description21);
    const next10 = normalize(description10_5);
    const nextNon = normalize(descriptionNonComputable);

    const nextPayload: Prisma.InputJsonObject = {
      ...(invoice.payloadAfip as Prisma.InputJsonObject),
      ...(next21 !== undefined ? { description21: next21 } : {}),
      ...(next10 !== undefined ? { description10_5: next10 } : {}),
      ...(nextNon !== undefined ? { descriptionNonComputable: nextNon } : {}),
    };

    const updated = await prisma.invoice.update({
      where: { id_invoice: invoice.id_invoice },
      data: { payloadAfip: nextPayload },
      select: { id_invoice: true, payloadAfip: true },
    });

    return res.status(200).json({
      success: true,
      invoice: updated,
    });
  }

  res.setHeader("Allow", ["GET", "PATCH"]);
  return res.status(405).end(`Method ${req.method} Not Allowed`);
}
