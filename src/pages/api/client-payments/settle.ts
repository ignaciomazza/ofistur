import type { NextApiRequest, NextApiResponse } from "next";
import prisma from "@/lib/prisma";
import { writeReceipt } from "@/lib/receipts/write";
import {
  settleInstallments,
  maySettleInstallments,
} from "@/lib/receipts/settlement";
import { jwtVerify, type JWTPayload } from "jose";
import { getFinanceSectionGrants } from "@/lib/accessControl";
import {
  toDateKeyInBuenosAiresLegacySafe,
  todayDateKeyInBuenosAires,
} from "@/lib/buenosAiresDate";

type TokenPayload = JWTPayload & {
  id_user?: number;
  userId?: number;
  uid?: number;
  id_agency?: number;
  agencyId?: number;
  aid?: number;
  role?: string;
  email?: string;
};

type DecodedAuth = {
  id_user: number;
  id_agency: number;
  role: string;
  email?: string;
};

type PersistedStatus = "PENDIENTE" | "PAGADA" | "CANCELADA";
type DerivedStatus = PersistedStatus | "VENCIDA";

type SettleBody = {
  paymentIds?: unknown;
  receiptId?: unknown;
  reason?: unknown;
};

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error("JWT_SECRET no configurado");

function getTokenFromRequest(req: NextApiRequest): string | null {
  if (req.cookies?.token) return req.cookies.token;
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7);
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

async function getUserFromAuth(
  req: NextApiRequest,
): Promise<DecodedAuth | null> {
  try {
    const tok = getTokenFromRequest(req);
    if (!tok) return null;

    const { payload } = await jwtVerify(
      tok,
      new TextEncoder().encode(JWT_SECRET),
    );
    const p = payload as TokenPayload;

    const id_user = Number(p.id_user ?? p.userId ?? p.uid) || undefined;
    const id_agency = Number(p.id_agency ?? p.agencyId ?? p.aid) || undefined;
    const role = String(p.role || "").toLowerCase();
    const email = p.email;

    if (id_user && !id_agency) {
      const u = await prisma.user.findUnique({
        where: { id_user },
        select: { id_agency: true, role: true, email: true },
      });
      if (u) {
        return {
          id_user,
          id_agency: u.id_agency,
          role: role || u.role.toLowerCase(),
          email: email ?? u.email ?? undefined,
        };
      }
    }

    if (!id_user && email) {
      const u = await prisma.user.findUnique({
        where: { email },
        select: { id_user: true, id_agency: true, role: true },
      });
      if (u) {
        return {
          id_user: u.id_user,
          id_agency: u.id_agency,
          role: u.role.toLowerCase(),
          email,
        };
      }
    }

    if (!id_user || !id_agency) return null;
    return { id_user, id_agency, role, email: email ?? undefined };
  } catch {
    return null;
  }
}

function normalizePersistedStatus(v: unknown): PersistedStatus {
  const s = String(v || "").trim().toUpperCase();
  if (s === "PAGADA") return "PAGADA";
  if (s === "CANCELADA") return "CANCELADA";
  return "PENDIENTE";
}

function deriveStatus(status: PersistedStatus, dueDate: Date): {
  derivedStatus: DerivedStatus;
  isOverdue: boolean;
} {
  if (status !== "PENDIENTE") {
    return { derivedStatus: status, isOverdue: false };
  }
  const dueKey = toDateKeyInBuenosAiresLegacySafe(dueDate);
  const todayKey = todayDateKeyInBuenosAires();
  const isOverdue = !!dueKey && !!todayKey && dueKey < todayKey;
  return { derivedStatus: isOverdue ? "VENCIDA" : "PENDIENTE", isOverdue };
}

function mapPaymentWithDerived<T extends { status: string; due_date: Date }>(
  payment: T,
): T & {
  status: PersistedStatus;
  derived_status: DerivedStatus;
  is_overdue: boolean;
} {
  const status = normalizePersistedStatus(payment.status);
  const { derivedStatus, isOverdue } = deriveStatus(status, payment.due_date);
  return {
    ...payment,
    status,
    derived_status: derivedStatus,
    is_overdue: isOverdue,
  };
}

function toDistinctIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const set = new Set<number>();
  for (const item of value) {
    const n = Number(item);
    if (Number.isFinite(n) && n > 0) set.add(Math.trunc(n));
  }
  return Array.from(set);
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }

  const auth = await getUserFromAuth(req);
  if (!auth) {
    return res.status(401).json({ error: "No autenticado" });
  }

  const role = String(auth.role || "").toLowerCase();
  const financeGrants = await getFinanceSectionGrants(
    auth.id_agency,
    auth.id_user,
  );
  const canFinance = await maySettleInstallments(
    auth.id_agency,
    role,
    financeGrants,
  );
  if (!canFinance) {
    return res.status(403).json({ error: "Sin permisos" });
  }

  try {
    const body = (req.body || {}) as SettleBody;
    const paymentIds = toDistinctIds(body.paymentIds);
    const receiptId = Number(body.receiptId);
    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim()
        : undefined;

    if (paymentIds.length === 0) {
      return res.status(400).json({ error: "paymentIds es requerido" });
    }
    if (!Number.isFinite(receiptId) || receiptId <= 0) {
      return res.status(400).json({ error: "receiptId inválido" });
    }

    return await writeReceipt(res, auth.id_agency, async (tx, res) => {
      const { currency, totalInstallments } = await settleInstallments(
        tx,
        auth,
        receiptId,
        paymentIds,
        reason,
      );
      const settled = await tx.clientPayment.findMany({
        where: { id_payment: { in: paymentIds } },
        include: {
          booking: {
            select: {
              id_booking: true,
              agency_booking_id: true,
              details: true,
              status: true,
            },
          },
          client: {
            select: {
              id_client: true,
              agency_client_id: true,
              first_name: true,
              last_name: true,
            },
          },
          service: {
            select: {
              id_service: true,
              agency_service_id: true,
              description: true,
              type: true,
            },
          },
          receipt: {
            select: {
              id_receipt: true,
              receipt_number: true,
              issue_date: true,
              amount: true,
              amount_currency: true,
            },
          },
        },
      });

      return res.status(200).json({
        payments: settled.map((payment) => mapPaymentWithDerived(payment)),
        receipt_id: receiptId,
        total: totalInstallments,
        currency,
      });
    });
  } catch (error) {
    console.error("[client-payments/settle][POST]", error);
    const msg =
      error instanceof Error
        ? error.message
        : "Error al registrar el pago de cuotas";
    return res.status(500).json({ error: msg });
  }
}
