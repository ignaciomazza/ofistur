import { normalizeCurrencyCode } from "@/lib/groups/currency";
import { readGroupReceiptPaymentsFromMetadata } from "@/lib/groups/groupReceiptMetadata";
import {
  asPayloadObject,
  normalizeGroupOperatorPaymentLines,
} from "@/lib/groups/operatorPaymentsValidation";

export type GroupCashLine = {
  amount: number;
  currency: string;
  accountId: number | null;
  account: string | null;
  paymentMethodId: number | null;
  paymentMethod: string | null;
};

type ReceiptCashSource = {
  amount: unknown;
  currency: string;
  amount_currency: string;
  counter_amount: unknown;
  counter_currency: string | null;
  account: string | null;
  payment_method: string | null;
  metadata: unknown;
};

const amountNumber = (value: unknown) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
};

/** Payment lines are cash movements; the header is a fallback, never an extra movement. */
export function groupReceiptCashLines(
  receipt: ReceiptCashSource,
): GroupCashLine[] {
  const payments = readGroupReceiptPaymentsFromMetadata(
    receipt.metadata,
  ).filter((p) => p.amount > 0);
  if (payments.length)
    return payments.map((p) => ({
      amount: p.amount,
      currency: normalizeCurrencyCode(p.payment_currency),
      accountId: p.account_id ?? null,
      account: p.credit_account_id ? null : p.account || receipt.account,
      paymentMethodId: p.payment_method_id ?? null,
      paymentMethod: p.payment_method || receipt.payment_method,
    }));
  const hasCounter =
    receipt.counter_amount != null && !!receipt.counter_currency;
  return [
    {
      amount: amountNumber(
        hasCounter ? receipt.counter_amount : receipt.amount,
      ),
      currency: normalizeCurrencyCode(
        hasCounter
          ? receipt.counter_currency
          : receipt.amount_currency || receipt.currency,
      ),
      accountId: null,
      account: receipt.account,
      paymentMethodId: null,
      paymentMethod: receipt.payment_method,
    },
  ];
}

export function groupOperatorCashLines(payment: {
  amount: unknown;
  currency: string;
  account: string | null;
  payment_method: string | null;
  payload: unknown;
}): GroupCashLine[] {
  const payments = normalizeGroupOperatorPaymentLines(
    asPayloadObject(payment.payload).payments,
    payment.currency,
  );
  if (payments.length)
    return payments.map((p) => ({
      amount: p.amount,
      currency: normalizeCurrencyCode(p.payment_currency),
      accountId: null,
      account: p.account ?? payment.account,
      paymentMethodId: null,
      paymentMethod: p.payment_method,
    }));
  return [
    {
      amount: amountNumber(payment.amount),
      currency: normalizeCurrencyCode(payment.currency),
      accountId: null,
      account: payment.account,
      paymentMethodId: null,
      paymentMethod: payment.payment_method,
    },
  ];
}

export function cashLineMatchesAccount(
  line: GroupCashLine,
  account: { id_account: number; name: string },
  currency: string,
): boolean {
  if (line.currency !== normalizeCurrencyCode(currency)) return false;
  // A stored ID takes precedence over a stale display name after an account rename.
  return line.accountId != null
    ? line.accountId === account.id_account
    : !!line.account && line.account.trim() === account.name.trim();
}
