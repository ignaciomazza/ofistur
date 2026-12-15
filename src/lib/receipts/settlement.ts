import { Prisma } from "@/lib/prisma";
import { ReceiptConflict } from "./write";
import { withReceiptCredits } from "./excess";
import {
  receiptCustomerAmounts,
  type ReceiptAmounts,
} from "@/utils/receipts/paidByCurrency";
import { ensurePlanFeatureAccess } from "@/lib/planAccess.server";
import { canAccessFinanceSection } from "@/utils/permissions";
const RO_SETTLE = new Set([
  "vendedor",
  "administrativo",
  "gerente",
  "desarrollador",
  "lider",
]);

export async function maySettleInstallments(
  agencyId: number,
  role: string,
  grants: Parameters<typeof canAccessFinanceSection>[1],
) {
  if (
    !RO_SETTLE.has(role.toLowerCase()) ||
    !canAccessFinanceSection(role.toLowerCase(), grants, "payment_plans")
  )
    return false;
  return (await ensurePlanFeatureAccess(agencyId, "payment_plans")).allowed;
}

export function installmentPrincipal(
  receipt: ReceiptAmounts,
  currency: string,
) {
  // El recargo del medio de pago no cancela capital de una cuota.
  const amounts = receiptCustomerAmounts(
    {
      ...receipt,
      payment_fee_amount: null,
      payments: receipt.payments?.map((p) => ({ ...p, fee_amount: null })),
    },
    true,
  );
  return new Prisma.Decimal(amounts[currency] ?? 0);
}

// Invocar dentro del bloqueo de escritura de recibos de la agencia.
export async function settleInstallments(
  tx: Prisma.TransactionClient,
  auth: { id_agency: number; id_user: number },
  receiptId: number,
  paymentIds: number[],
  reason?: string,
) {
  const payments = await tx.clientPayment.findMany({
    where: {
      id_payment: { in: paymentIds },
      id_agency: auth.id_agency,
    },
    select: {
      id_payment: true,
      booking_id: true,
      client_id: true,
      currency: true,
      status: true,
      amount: true,
    },
  });

  if (payments.length !== paymentIds.length) {
    throw new ReceiptConflict("Alguna cuota no existe", 404);
  }

  const first = payments[0];
  const bookingId = first.booking_id;
  const clientId = first.client_id;
  const currency = String(first.currency || "").toUpperCase();

  for (const payment of payments) {
    const status = payment.status;
    if (status !== "PENDIENTE") {
      throw new ReceiptConflict(
        "Solo podés liquidar cuotas en estado PENDIENTE.",
        400,
      );
    }
    if (payment.booking_id !== bookingId) {
      throw new ReceiptConflict(
        "Todas las cuotas deben pertenecer a la misma reserva.",
        400,
      );
    }
    if (payment.client_id !== clientId) {
      throw new ReceiptConflict(
        "Todas las cuotas deben pertenecer al mismo pax.",
        400,
      );
    }
    if (String(payment.currency || "").toUpperCase() !== currency) {
      throw new ReceiptConflict(
        "Todas las cuotas seleccionadas deben tener la misma moneda.",
        400,
      );
    }
  }

  const receipt = await tx.receipt.findUnique({
    where: { id_receipt: receiptId },
    select: {
      id_receipt: true,
      id_agency: true,
      bookingId_booking: true,
      amount: true,
      amount_currency: true,
      base_amount: true,
      base_currency: true,
      payments: { select: { amount: true, payment_currency: true } },
      service_allocations: {
        select: {
          service_id: true,
          amount_service: true,
          service_currency: true,
          amount_payment: true,
          payment_currency: true,
        },
      },
      issue_date: true,
      clientIds: true,
      booking: { select: { id_agency: true } },
    },
  });

  if (!receipt) {
    throw new ReceiptConflict("Recibo no encontrado", 404);
  }

  const receiptAgency = receipt.booking?.id_agency ?? receipt.id_agency;
  if (receiptAgency !== auth.id_agency) {
    throw new ReceiptConflict("Recibo fuera de tu agencia", 403);
  }

  if (receipt.bookingId_booking !== bookingId) {
    throw new ReceiptConflict(
      "El recibo debe estar asociado a la misma reserva de las cuotas.",
      400,
    );
  }

  if (
    Array.isArray(receipt.clientIds) &&
    receipt.clientIds.length > 0 &&
    !receipt.clientIds.includes(clientId)
  ) {
    throw new ReceiptConflict(
      "El recibo no está asociado al pax de las cuotas seleccionadas.",
      400,
    );
  }

  const totalInstallments = payments.reduce(
    (acc, p) => acc.plus(new Prisma.Decimal(p.amount)),
    new Prisma.Decimal(0),
  );
  const [projected] = await withReceiptCredits(tx, auth.id_agency, [receipt]);
  // Las cuotas se liquidan por capital. Conservar la regla de importes
  // sin recargos y separar el crédito transferido al pax.
  const receiptAmount = installmentPrincipal(projected, currency);
  const diff = totalInstallments.minus(receiptAmount).abs();

  if (diff.greaterThan(new Prisma.Decimal("0.009"))) {
    throw new ReceiptConflict(
      "El monto aplicado a la reserva debe coincidir con la suma de las cuotas seleccionadas.",
      400,
    );
  }

  const note =
    reason ??
    `Pago registrado con recibo N° ${receipt.id_receipt} para ${payments.length} cuota(s)`;

  const used = await tx.clientPayment.findFirst({
    where: {
      id_agency: auth.id_agency,
      receipt_id: receipt.id_receipt,
      status: "PAGADA",
    },
    select: { id_payment: true },
  });
  if (used)
    throw new ReceiptConflict("Este recibo ya se aplicó a otras cuotas.", 409);
  const updated = await tx.clientPayment.updateMany({
    where: {
      id_agency: auth.id_agency,
      id_payment: { in: paymentIds },
      status: "PENDIENTE",
      receipt_id: null,
    },
    data: {
      status: "PAGADA",
      receipt_id: receipt.id_receipt,
      paid_at: receipt.issue_date ?? new Date(),
      paid_by: auth.id_user,
      status_reason: note,
    },
  });

  if (updated.count !== paymentIds.length)
    throw new ReceiptConflict(
      "Las cuotas cambiaron. Actualizá la selección.",
      409,
    );
  await tx.clientPaymentAudit.createMany({
    data: paymentIds.map((id_payment) => ({
      client_payment_id: id_payment,
      id_agency: auth.id_agency,
      action: "STATUS_CHANGE",
      from_status: "PENDIENTE",
      to_status: "PAGADA",
      reason: note,
      changed_by: auth.id_user,
      data: {
        receipt_id: receipt.id_receipt,
        mode: paymentIds.length > 1 ? "bulk" : "single",
      },
    })),
  });

  return { totalInstallments, currency };
}
