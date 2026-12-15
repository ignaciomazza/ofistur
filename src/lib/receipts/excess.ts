import type { Prisma } from "@prisma/client";
import { addMoney, receiptCurrency } from "@/utils/receipts/paidByCurrency";

export const EXCESS_SUFFIX = "(excedente a cuenta corriente pax)";

type Movement = {
  reference: string | null;
  doc_type: string | null;
  concept: string;
  account: { client_id: number | null };
};

export function isClientExcess(e: Movement, receiptId: number) {
  const key = "REC-" + receiptId;
  return (
    e.doc_type === "receipt" &&
    e.account.client_id != null &&
    (e.reference === key + "-EXCESS" ||
      (e.reference === key && e.concept.endsWith(EXCESS_SUFFIX)))
  );
}

export function isClientDeposit(e: Movement, receiptId: number) {
  const key = "REC-" + receiptId;
  return (
    e.doc_type === "adjust_up" &&
    e.account.client_id != null &&
    (e.reference?.startsWith(key + "-LINE-") ||
      (e.reference === key && e.concept.endsWith("(agregar saldo)")))
  );
}

export function managedReference(
  id: number,
  reference?: string | null,
  concept?: string | null,
) {
  const key = "REC-" + id;
  return (
    reference === key + "-EXCESS" ||
    reference?.startsWith(key + "-LINE-") ||
    (reference === key &&
      (concept?.endsWith(EXCESS_SUFFIX) ||
        concept?.endsWith("(agregar saldo)")))
  );
}

// La reserva sólo pierde la parte transferida al emitir el recibo. Consultar
// el saldo actual de la cuenta volvería a aplicarla cuando el pax la use.
export async function receiptCreditProjection(
  tx: Pick<Prisma.TransactionClient, "creditEntry">,
  agencyId: number,
  receipts: { id_receipt: number }[],
) {
  const amounts = new Map<number, Record<string, number>>();
  const deposits = new Map<number, Record<string, number>>();
  const ids = [
    ...new Set(receipts.map((r) => r.id_receipt).filter((id) => id > 0)),
  ];
  if (ids.length) {
    const entries = await tx.creditEntry.findMany({
      where: {
        id_agency: agencyId,
        receipt_id: { in: ids },
        doc_type: { in: ["receipt", "adjust_up"] },
        reference: { startsWith: "REC-" },
        account: {
          id_agency: agencyId,
          client_id: { not: null },
          operator_id: null,
        },
      },
      select: {
        receipt_id: true,
        amount: true,
        currency: true,
        reference: true,
        doc_type: true,
        concept: true,
        account: { select: { client_id: true, currency: true } },
      },
    });
    for (const e of entries) {
      const id = e.receipt_id;
      if (!id || Number(e.amount) <= 0) continue;
      const target = isClientExcess(e, id)
        ? amounts
        : isClientDeposit(e, id)
          ? deposits
          : null;
      if (!target) continue;
      const code = receiptCurrency(e.currency);
      if (receiptCurrency(e.account.currency) !== code) continue;
      const totals = target.get(id) ?? {};
      addMoney(totals, code, Number(e.amount));
      target.set(id, totals);
    }
  }
  // Exponer sólo los importes del comprobante, sin datos de las cuentas.
  return <T extends { id_receipt: number }>(receipt: T) => ({
    ...receipt,
    credit_excess_by_currency: amounts.get(receipt.id_receipt),
    credit_added_by_currency: deposits.get(receipt.id_receipt),
  });
}

export async function withReceiptCredits<T extends { id_receipt: number }>(
  tx: Pick<Prisma.TransactionClient, "creditEntry">,
  agencyId: number,
  receipts: T[],
) {
  const project = await receiptCreditProjection(tx, agencyId, receipts);
  return receipts.map(project);
}
