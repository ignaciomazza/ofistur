import { normalizeCurrencyCode } from "@/lib/groups/currency";
import {
  DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
  normalizeReceiptAdjustmentLabel,
} from "@/utils/receipts/paymentAdjustments";
import {
  normalizeReceiptPdfManualItems,
  type ReceiptPdfManualItem,
} from "@/utils/receipts/pdfItemsPayload";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const toNumber = (value: unknown): number => {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

const toPositiveIntOrNull = (value: unknown): number | null => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.trunc(parsed);
};

const toOptionalString = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const toOptionalDate = (value: unknown): Date | null => {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
};

export type GroupReceiptStoredPaymentLine = {
  amount: number;
  payment_currency: string;
  fee_amount: number;
  payment_method_id?: number | null;
  account_id?: number | null;
  operator_id?: number | null;
  credit_account_id?: number | null;
  payment_method?: string | null;
  account?: string | null;
  fee_mode?: "FIXED" | "PERCENT";
  fee_value?: number;
  fee_label?: string | null;
};

export const OPERATOR_CREDIT_METHOD = "Crédito operador";
export const VIRTUAL_OPERATOR_CREDIT_METHOD_ID = 999_000_000;

export function isOperatorCreditMethodName(value: unknown): boolean {
  return typeof value === "string" &&
    value.trim().toLowerCase() === OPERATOR_CREDIT_METHOD.toLowerCase();
}

export function normalizeGroupReceiptStoredPayments(
  raw: unknown,
): GroupReceiptStoredPaymentLine[] {
  if (!Array.isArray(raw)) return [];
  const out: GroupReceiptStoredPaymentLine[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const amount = Math.max(0, toNumber(item.amount));
    const feeAmount = Math.max(0, toNumber(item.fee_amount));
    const operatorId = item.operator_id;
    const creditAccountId = item.credit_account_id;
    const paymentCurrency = normalizeCurrencyCode(
      item.payment_currency ?? item.paymentCurrency ?? "ARS",
    );
    const paymentMethodId = toPositiveIntOrNull(
      item.payment_method_id ?? item.paymentMethodId,
    );
    const paymentMethod = toOptionalString(item.payment_method ?? item.paymentMethod);
    if (
      amount <= 0 && feeAmount <= 0 &&
      !operatorId && !creditAccountId &&
      paymentMethodId !== VIRTUAL_OPERATOR_CREDIT_METHOD_ID &&
      !isOperatorCreditMethodName(paymentMethod)
    ) continue;
    const accountId = toPositiveIntOrNull(item.account_id ?? item.accountId);
    const feeModeRaw = String(item.fee_mode ?? item.feeMode ?? "")
      .trim()
      .toUpperCase();
    const feeMode =
      feeModeRaw === "FIXED" || feeModeRaw === "PERCENT"
        ? (feeModeRaw as "FIXED" | "PERCENT")
        : undefined;
    const feeValueRaw = toNumber(item.fee_value ?? item.feeValue);
    const feeValue =
      feeMode != null && Number.isFinite(feeValueRaw)
        ? Math.max(0, feeValueRaw)
        : undefined;

    out.push({
      amount,
      payment_currency: paymentCurrency,
      fee_amount: feeAmount,
      payment_method_id: paymentMethodId,
      account_id: accountId,
      ...(operatorId != null ? { operator_id: parseCreditId(operatorId) } : {}),
      ...(creditAccountId != null ? { credit_account_id: parseCreditId(creditAccountId) } : {}),
      payment_method: paymentMethod,
      account: toOptionalString(item.account),
      fee_mode: feeMode,
      fee_value: feeValue,
      fee_label:
        feeAmount > 0
          ? normalizeReceiptAdjustmentLabel(
              item.fee_label ??
                item.feeLabel ??
                DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
            )
          : null,
    });
  }
  return out;
}

function parseCreditId(value: unknown): number {
  const id = typeof value === "number" || typeof value === "string" ? Number(value) : 0;
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? id : 0;
}

export function asGroupReceiptMetadata(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) return {};
  return { ...raw };
}

export function readGroupReceiptPaymentsFromMetadata(
  metadataRaw: unknown,
): GroupReceiptStoredPaymentLine[] {
  const metadata = asGroupReceiptMetadata(metadataRaw);
  return normalizeGroupReceiptStoredPayments(metadata.payments);
}

export function withGroupReceiptPaymentsInMetadata(
  metadataRaw: unknown,
  payments: GroupReceiptStoredPaymentLine[],
): Record<string, unknown> {
  const metadata = asGroupReceiptMetadata(metadataRaw);
  return {
    ...metadata,
    payments,
  };
}

export type GroupReceiptPdfItemsPayload = {
  enabled: boolean;
  items: ReceiptPdfManualItem[];
  freeText: string;
};

export function normalizeGroupReceiptPdfItems(
  raw: unknown,
): GroupReceiptPdfItemsPayload {
  if (!isRecord(raw)) {
    return { enabled: false, items: [], freeText: "" };
  }

  const items = normalizeReceiptPdfManualItems(raw.items);
  const freeTextRaw = raw.freeText ?? raw.free_text;
  const freeText = typeof freeTextRaw === "string" ? freeTextRaw.trim() : "";
  const explicitEnabled =
    typeof raw.enabled === "boolean" ? raw.enabled : undefined;
  const enabled = explicitEnabled ?? (items.length > 0 || freeText.length > 0);

  return {
    enabled,
    items: enabled ? items : [],
    freeText: enabled ? freeText : "",
  };
}

export function readGroupReceiptPdfItemsFromMetadata(
  metadataRaw: unknown,
): GroupReceiptPdfItemsPayload {
  const metadata = asGroupReceiptMetadata(metadataRaw);
  return normalizeGroupReceiptPdfItems(metadata.pdf_items);
}

export function withGroupReceiptPdfItemsInMetadata(
  metadataRaw: unknown,
  pdfItems: unknown,
): Record<string, unknown> {
  const metadata = asGroupReceiptMetadata(metadataRaw);
  const normalized = normalizeGroupReceiptPdfItems(pdfItems);
  const next = { ...metadata };

  if (normalized.enabled && (normalized.items.length > 0 || normalized.freeText)) {
    next.pdf_items = {
      version: 1,
      items: normalized.items,
      ...(normalized.freeText ? { free_text: normalized.freeText } : {}),
    };
  } else {
    delete next.pdf_items;
  }

  return next;
}

export type GroupReceiptVerificationSource = "columns" | "metadata";

export type GroupReceiptVerificationState = {
  status: "PENDING" | "VERIFIED";
  verifiedAt: Date | null;
  verifiedBy: number | null;
  source: GroupReceiptVerificationSource;
};

const normalizeVerificationStatus = (
  value: unknown,
): "PENDING" | "VERIFIED" => {
  const normalized = String(value || "")
    .trim()
    .toUpperCase();
  return normalized === "VERIFIED" ? "VERIFIED" : "PENDING";
};

function readVerificationFromMetadata(metadataRaw: unknown): {
  status: "PENDING" | "VERIFIED";
  verifiedAt: Date | null;
  verifiedBy: number | null;
} {
  const metadata = asGroupReceiptMetadata(metadataRaw);
  const verification = asGroupReceiptMetadata(metadata.verification);
  const status = normalizeVerificationStatus(
    verification.status ?? verification.verification_status,
  );
  const verifiedAt =
    status === "VERIFIED"
      ? toOptionalDate(verification.verified_at)
      : null;
  const verifiedBy =
    status === "VERIFIED" ? toPositiveIntOrNull(verification.verified_by) : null;
  return {
    status,
    verifiedAt,
    verifiedBy,
  };
}

export function resolveGroupReceiptVerificationState(args: {
  hasVerificationColumns: boolean;
  columnStatus?: unknown;
  columnVerifiedAt?: unknown;
  columnVerifiedBy?: unknown;
  metadata?: unknown;
}): GroupReceiptVerificationState {
  if (args.hasVerificationColumns) {
    const status = normalizeVerificationStatus(args.columnStatus);
    return {
      status,
      verifiedAt: status === "VERIFIED" ? toOptionalDate(args.columnVerifiedAt) : null,
      verifiedBy:
        status === "VERIFIED" ? toPositiveIntOrNull(args.columnVerifiedBy) : null,
      source: "columns",
    };
  }

  const fallback = readVerificationFromMetadata(args.metadata);
  return {
    status: fallback.status,
    verifiedAt: fallback.verifiedAt,
    verifiedBy: fallback.verifiedBy,
    source: "metadata",
  };
}

export function withGroupReceiptVerificationInMetadata(args: {
  metadata: unknown;
  status: "PENDING" | "VERIFIED";
  verifiedAt?: Date | null;
  verifiedBy?: number | null;
}): Record<string, unknown> {
  const metadata = asGroupReceiptMetadata(args.metadata);
  return {
    ...metadata,
    verification: {
      status: args.status,
      verified_at:
        args.status === "VERIFIED"
          ? (args.verifiedAt ?? new Date()).toISOString()
          : null,
      verified_by:
        args.status === "VERIFIED" ? toPositiveIntOrNull(args.verifiedBy) : null,
    },
  };
}
