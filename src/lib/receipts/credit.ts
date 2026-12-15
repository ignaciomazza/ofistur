import { EXCESS_SUFFIX, isClientExcess } from "./excess";
import { Prisma } from "@/lib/prisma";
import { getNextAgencyCounter } from "@/lib/agencyCounters";
import { ensurePlanFeatureAccess } from "@/lib/planAccess.server";
import { moneyRound, receiptCurrency } from "@/utils/receipts/paidByCurrency";
import {
  VIRTUAL_CLIENT_CREDIT_METHOD_ID,
  VIRTUAL_OPERATOR_CREDIT_METHOD_ID,
  isClientCreditMethodName,
  isOperatorCreditMethodName,
} from "@/utils/receipts/creditMethods";
import { ReceiptConflict } from "./write";

type Payment = {
  payment_method_id: number;
  payment_currency?: string | null;
  amount: number;
  account_id?: number | null;
  credit_account_id?: number;
  client_id?: number;
  operator_id?: number;
  client_credit_mode?: string;
};
type Context = {
  agencyId: number;
  userId: number;
  canCredit: boolean;
  receipt: {
    id_receipt: number;
    concept: string;
    bookingId_booking: number | null;
    clientIds: number[];
  };
  payments?: Payment[];
  excess?: Record<string, number>;
  recipient?: number | null;
  reductions?: Record<string, number>;
  editing?: boolean;
};

// Sólo administrar los asientos del formulario. Los movimientos manuales
// asociados al mismo comprobante no son parte del importe del recibo.
export async function syncReceiptCredit(
  tx: Prisma.TransactionClient,
  ctx: Context,
) {
  const { agencyId, receipt, payments = [], editing = false } = ctx;
  const rid = receipt.id_receipt;
  const legacy = "REC-" + rid;
  const prefix = legacy + "-LINE-";
  const surplus = legacy + "-EXCESS";
  const methods = payments.length
    ? await tx.financePaymentMethod.findMany({
        where: {
          id_agency: agencyId,
          id_method: { in: payments.map((p) => p.payment_method_id) },
        },
        select: { id_method: true, name: true },
      })
    : [];
  const lines = payments.flatMap((p) => {
    const name =
      methods.find((m) => m.id_method === p.payment_method_id)?.name || "";
    const client =
      p.payment_method_id === VIRTUAL_CLIENT_CREDIT_METHOD_ID ||
      isClientCreditMethodName(name);
    const operator =
      p.payment_method_id === VIRTUAL_OPERATOR_CREDIT_METHOD_ID ||
      isOperatorCreditMethodName(name);
    if (!client && !operator) {
      if (p.credit_account_id)
        throw new ReceiptConflict(
          "El medio de pago no corresponde a una cuenta corriente.",
          400,
        );
      return [];
    }
    if (
      !p.credit_account_id ||
      !(client ? p.client_id : p.operator_id) ||
      p.account_id
    )
      throw new ReceiptConflict(
        "Revisá el titular y la cuenta corriente del pago.",
        400,
      );
    return [
      {
        id: p.credit_account_id,
        currency: receiptCurrency(p.payment_currency),
        client_id: client ? p.client_id : null,
        operator_id: operator ? p.operator_id : null,
        doc_type: client
          ? p.client_credit_mode === "CREDIT"
            ? "adjust_up"
            : "adjust_down"
          : "receipt",
        amount: moneyRound(p.amount),
      },
    ];
  });
  const excess = Object.entries(ctx.excess ?? {}).filter(
    ([, amount]) => amount > 0,
  );
  if (!editing && !lines.length && !excess.length) return;
  const existing = editing
    ? await tx.creditEntry.findMany({
        where: { id_agency: agencyId, receipt_id: rid },
        include: {
          account: { select: { client_id: true, operator_id: true } },
        },
        orderBy: { id_entry: "asc" },
      })
    : [];
  const oldLines = existing.filter((e) => e.reference?.startsWith(prefix));
  const oldExcess = existing.filter((e) => isClientExcess(e, rid));
  if (
    ctx.payments &&
    existing.some(
      (e) =>
        e.reference === legacy &&
        !oldExcess.includes(e) &&
        (e.account.operator_id ||
          e.doc_type === "adjust_up" ||
          e.doc_type === "adjust_down"),
    )
  ) {
    throw new ReceiptConflict(
      "Este recibo tiene pagos históricos en cuenta corriente. Conciliá sus movimientos antes de modificar el pago.",
    );
  }
  const changeLines =
    !!ctx.payments &&
    (oldLines.length !== lines.length ||
      oldLines.some((e, i) => {
        const line = lines[i];
        return (
          e.account_id !== line.id ||
          e.doc_type !== line.doc_type ||
          e.currency !== line.currency ||
          e.account.client_id !== line.client_id ||
          e.account.operator_id !== line.operator_id ||
          !e.amount.equals(line.amount)
        );
      }));
  const reductions = { ...ctx.reductions };
  const adjustments = oldExcess
    .map((e) => {
      const reduce = Math.min(
        Number(e.amount),
        Math.max(0, reductions[e.currency] || 0),
      );
      reductions[e.currency] = moneyRound(
        (reductions[e.currency] || 0) - reduce,
      );
      if (
        Number(e.amount) > reduce &&
        !receipt.clientIds.includes(e.account.client_id!)
      )
        throw new ReceiptConflict(
          "El pax con crédito debe seguir asociado al recibo.",
        );
      return { e, reduce };
    })
    .filter((a) => a.reduce > 0);
  if (!changeLines && !excess.length && !adjustments.length) return;
  if (
    !ctx.canCredit ||
    !(await ensurePlanFeatureAccess(agencyId, "credits", tx)).allowed
  )
    throw new ReceiptConflict(
      "Sin acceso a cuentas corrientes. No se guardaron cambios.",
      403,
    );

  const update = async (id: number, delta: Prisma.Decimal) => {
    const result = await tx.creditAccount.updateMany({
      where: { id_agency: agencyId, id_credit_account: id },
      data: { balance: { increment: delta } },
    });
    if (result.count !== 1)
      throw new ReceiptConflict("La cuenta corriente cambió.");
  };
  for (const { e, reduce } of adjustments) {
    const remaining = e.amount.minus(reduce);
    await update(e.account_id, new Prisma.Decimal(reduce).negated());
    if (remaining.isZero())
      await tx.creditEntry.delete({ where: { id_entry: e.id_entry } });
    else
      await tx.creditEntry.update({
        where: { id_entry: e.id_entry },
        data: { amount: remaining },
      });
  }
  async function post(
    account_id: number,
    currency: string,
    amount: number,
    doc_type: string,
    reference: string,
    concept: string,
  ) {
    const value = new Prisma.Decimal(amount);
    await tx.creditEntry.create({
      data: {
        id_agency: agencyId,
        agency_credit_entry_id: await getNextAgencyCounter(
          tx,
          agencyId,
          "credit_entry",
        ),
        account_id,
        created_by: ctx.userId,
        concept,
        amount: value,
        currency,
        doc_type,
        reference,
        booking_id: receipt.bookingId_booking,
        receipt_id: rid,
      },
    });
    await update(
      account_id,
      doc_type === "adjust_down" ? value.negated() : value,
    );
  }
  if (changeLines) {
    for (const e of oldLines) {
      await update(
        e.account_id,
        e.doc_type === "adjust_down" ? e.amount : e.amount.negated(),
      );
      await tx.creditEntry.delete({ where: { id_entry: e.id_entry } });
    }
    for (const [idx, line] of lines.entries()) {
      const account = await tx.creditAccount.findFirst({
        where: {
          id_credit_account: line.id,
          id_agency: agencyId,
          enabled: true,
          client_id: line.client_id,
          operator_id: line.operator_id,
          currency: line.currency,
        },
      });
      if (!account)
        throw new ReceiptConflict(
          "La cuenta no está habilitada para ese titular y moneda.",
          400,
        );
      await post(
        line.id,
        line.currency,
        line.amount,
        line.doc_type,
        prefix + idx,
        receipt.concept,
      );
    }
  }
  for (const [currency, value] of excess) {
    const client_id = ctx.recipient;
    if (!client_id || !receipt.clientIds.includes(client_id))
      throw new ReceiptConflict("Falta el titular del excedente.", 400);
    const where = {
      id_agency: agencyId,
      client_id,
      operator_id: null,
      currency,
    };
    const accounts = await tx.creditAccount.findMany({
      where,
      orderBy: { id_credit_account: "asc" },
    });
    const active = accounts.filter((a) => a.enabled);
    if (accounts.length && active.length !== 1)
      throw new ReceiptConflict(
        "Revisá las cuentas habilitadas del pax en " +
          currency +
          " antes de acreditar el excedente.",
      );
    const account =
      active[0] ??
      (await tx.creditAccount.create({
        data: {
          ...where,
          agency_credit_account_id: await getNextAgencyCounter(
            tx,
            agencyId,
            "credit_account",
          ),
        },
      }));
    await post(
      account.id_credit_account,
      currency,
      value,
      "receipt",
      surplus,
      receipt.concept + " " + EXCESS_SUFFIX,
    );
  }
}
