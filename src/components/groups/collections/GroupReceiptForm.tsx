"use client";
import ReceiptServiceAllocationSection from "@/components/receipts/receipt-form/ReceiptServiceAllocationSection";
import { useManualServiceAllocations } from "@/hooks/receipts/useManualServiceAllocations";
import { OPERATOR_CREDIT_METHOD as CREDIT_METHOD, VIRTUAL_OPERATOR_CREDIT_METHOD_ID as VIRTUAL_CREDIT_METHOD_ID, isOperatorCreditMethodName } from "@/lib/groups/groupReceiptMetadata";
import { validateGroupReceiptServiceAllocations } from "@/lib/groups/receiptServiceAllocations";
import { buildServiceAllocationAvailabilityByCurrency } from "@/utils/receipts/serviceAllocationBudget";

import React, {
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import Spinner from "@/components/Spinner";
import { toast } from "react-toastify";
import type { Client } from "@/types";
import { authFetch } from "@/utils/authFetch";

import type {
  AttachableReceiptOption,
  CurrencyCode,
  ReceiptPayload,
  ServiceLite,
  FinanceAccount,
  FinanceCurrency,
  FinancePaymentMethod,
  SubmitResult,
  ReceiptPaymentFeeMode,
  ReceiptPaymentLine,
  ReceiptServiceAllocationLine,
} from "@/types/receipts";

import {
  asArray,
  parseAmountInput,
} from "@/utils/receipts/receiptForm";
import { formatMoneyInput } from "@/utils/moneyInput";
import { filterAccountsByCurrency } from "@/utils/receipts/accounts";
import {
  DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
  normalizeReceiptAdjustmentLabel,
} from "@/utils/receipts/paymentAdjustments";
import { normalizeReceiptPdfManualItems } from "@/utils/receipts/pdfItemsPayload";
import type { GroupFinanceContextOption } from "@/components/groups/finance/contextTypes";

import { useFinancePicks } from "@/hooks/receipts/useFinancePicks";
import { useGroupContextSearch } from "@/components/groups/collections/receipt-form/hooks/useGroupContextSearch";
import { useGroupReceiptSearch } from "@/components/groups/collections/receipt-form/hooks/useGroupReceiptSearch";
import { useServicesForGroupContext } from "@/components/groups/collections/receipt-form/hooks/useServicesForGroupContext";

import { attachExistingReceipt } from "@/services/receipts/attach";

import GroupReceiptHeader from "@/components/groups/collections/receipt-form/GroupReceiptHeader";
import GroupContextSection from "@/components/groups/collections/receipt-form/GroupContextSection";
import GroupAttachReceiptSection from "@/components/groups/collections/receipt-form/GroupAttachReceiptSection";
import GroupCreateReceiptFields from "@/components/groups/collections/receipt-form/GroupCreateReceiptFields";

type Mode = "agency" | "context";

const CREDIT_ACCOUNTS_ENDPOINT = "/api/credit/account";

type CreditAccountOption = {
  id_credit_account: number;
  name: string;
  currency: string;
};

type OperatorLite = {
  id_operator: number;
  name: string;
};

type PaymentDraft = {
  key: string;
  amount: string;
  payment_method_id: number | null;
  account_id: number | null;
  payment_currency: string;
  fee_mode: "NONE" | ReceiptPaymentFeeMode;
  fee_value: string;
  fee_label: string;

  // crédito operador
  operator_id: number | null;

  // ✅ cuenta crédito (CreditAccount)
  credit_account_id: number | null;
};

type ManualPdfItemDraft = {
  key: string;
  description: string;
  date_label: string;
};

type InitialGroupReceiptPdfItems = {
  enabled?: boolean;
  items?: unknown;
  freeText?: unknown;
  free_text?: unknown;
} | null;

type ReceiptForDebt = {
  id_receipt?: number | null;
  amount?: number | string | null;
  amount_currency?: string | null;
  base_amount?: number | string | null;
  base_currency?: string | null;
  payment_fee_amount?: number | string | null;
  payment_fee_currency?: string | null;
  serviceIds?: number[] | null;
  service_allocations?: ReceiptServiceAllocationLine[];
  service_allocations_enabled?: boolean;
  payments?: Array<{
    amount?: number | string | null;
    payment_currency?: string | null;
    fee_amount?: number | string | null;
  }> | null;
};

const DEBT_TOLERANCE = 0.01;

const uid = () => `${Date.now()}_${Math.random().toString(16).slice(2)}`;
const pad2 = (n: number) => String(n).padStart(2, "0");
const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const toInputDate = (value?: string | null) => {
  if (!value) return "";
  const raw = String(value).trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const normalizeCurrencyCodeLoose = (raw: string | null | undefined): string => {
  const s = (raw || "").trim().toUpperCase();
  if (!s) return "ARS";
  const map: Record<string, string> = {
    U$D: "USD",
    U$S: "USD",
    US$: "USD",
    USD$: "USD",
    AR$: "ARS",
    $: "ARS",
  };
  return map[s] || s;
};

const toNumberLoose = (value: unknown): number => {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const parsed = parseAmountInput(value);
    if (parsed != null && Number.isFinite(parsed)) return parsed;
    const numeric = Number(value.replace(",", "."));
    return Number.isFinite(numeric) ? numeric : 0;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
};

const addReceiptToPaidByCurrency = (
  target: Record<string, number>,
  receipt: ReceiptForDebt,
) => {
  const amountCurrency = normalizeCurrencyCodeLoose(
    receipt.amount_currency || "ARS",
  );
  const amountValue = toNumberLoose(receipt.amount ?? 0);
  const feeValue = toNumberLoose(receipt.payment_fee_amount ?? 0);
  const baseValue = toNumberLoose(receipt.base_amount ?? 0);
  const baseCurrency = receipt.base_currency
    ? normalizeCurrencyCodeLoose(receipt.base_currency)
    : null;
  const paymentLines = Array.isArray(receipt.payments) ? receipt.payments : [];

  if (baseCurrency && Math.abs(baseValue) > DEBT_TOLERANCE) {
    const lineFeeTotal = paymentLines.reduce(
      (sum, line) => sum + toNumberLoose(line?.fee_amount ?? 0),
      0,
    );
    const feeRemainder = feeValue - lineFeeTotal;
    const feeInBase =
      (paymentLines.length > 0
        ? paymentLines.reduce((sum, line) => {
            const lineCurrency = normalizeCurrencyCodeLoose(
              line?.payment_currency || amountCurrency,
            );
            if (lineCurrency !== baseCurrency) return sum;
            return sum + toNumberLoose(line?.fee_amount ?? 0);
          }, 0)
        : amountCurrency === baseCurrency
          ? feeValue
          : 0) +
      (Math.abs(feeRemainder) > DEBT_TOLERANCE &&
      amountCurrency === baseCurrency
        ? feeRemainder
        : 0);
    const credited = baseValue + feeInBase;
    if (Math.abs(credited) <= DEBT_TOLERANCE) return;
    target[baseCurrency] = round2((target[baseCurrency] || 0) + credited);
    return;
  }

  if (paymentLines.length > 0) {
    let lineFeeTotal = 0;
    for (const line of paymentLines) {
      const lineCurrency = normalizeCurrencyCodeLoose(
        line?.payment_currency || amountCurrency,
      );
      const lineAmount = toNumberLoose(line?.amount ?? 0);
      const lineFee = toNumberLoose(line?.fee_amount ?? 0);
      lineFeeTotal += lineFee;
      const credited = lineAmount + lineFee;
      if (Math.abs(credited) <= DEBT_TOLERANCE) continue;
      target[lineCurrency] = round2((target[lineCurrency] || 0) + credited);
    }
    const feeRemainder = feeValue - lineFeeTotal;
    if (Math.abs(feeRemainder) > DEBT_TOLERANCE) {
      target[amountCurrency] = round2(
        (target[amountCurrency] || 0) + feeRemainder,
      );
    }
    return;
  }

  const credited = amountValue + feeValue;
  if (Math.abs(credited) <= DEBT_TOLERANCE) return;
  target[amountCurrency] = round2((target[amountCurrency] || 0) + credited);
};

const calcPaymentLineFee = (line: {
  amount: string;
  fee_mode: "NONE" | ReceiptPaymentFeeMode;
  fee_value: string;
}) => {
  const amount = parseAmountInput(line.amount) ?? 0;
  const rawFeeValue = parseAmountInput(line.fee_value) ?? 0;
  if (line.fee_mode === "NONE") return 0;
  if (line.fee_mode === "PERCENT") {
    return round2(Math.max(0, amount) * (Math.max(0, rawFeeValue) / 100));
  }
  return round2(Math.max(0, rawFeeValue));
};

const formatCurrencyBreakdown = (values: Record<string, number>) => {
  const parts = Object.entries(values)
    .filter(([, value]) => Number.isFinite(value) && Math.abs(value) > 0.0001)
    .map(([currency, value]) =>
      new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value),
    );
  return parts.join(" + ");
};

const formatCurrencyMoney = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat("es-AR", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
};

export interface ReceiptFormProps {
  token: string | null;
  groupId?: string;
  groupPassengerId?: number | null;
  requireServiceSelection?: boolean;

  editingReceiptId?: number | null;
  isFormVisible?: boolean;
  setIsFormVisible?: React.Dispatch<React.SetStateAction<boolean>>;

  contextId?: number;
  allowAgency?: boolean;

  searchContexts?: (q: string) => Promise<GroupFinanceContextOption[]>;
  loadServicesForContext?: (contextId: number) => Promise<ServiceLite[]>;
  servicesCacheScope?: string | number | null;

  initialServiceIds?: number[];
  initialConcept?: string;
  initialAmount?: number;
  initialAmountWords?: string;
  initialAmountWordsCurrency?: CurrencyCode;
  initialPaymentDescription?: string;
  initialFeeAmount?: number;
  initialIssueDate?: string | null;
  initialBaseAmount?: number | string | null;
  initialBaseCurrency?: CurrencyCode | string | null;
  initialCounterAmount?: number | string | null;
  initialCounterCurrency?: CurrencyCode | string | null;
  initialCurrency?: CurrencyCode;
  initialPaymentMethodId?: number | null;
  initialFinanceAccountId?: number | null;
  initialClientIds?: number[];
  lockClientSelection?: boolean;
  lockedClientLabel?: string | null;
  initialPayments?: ReceiptPaymentLine[];
  initialPdfItems?: InitialGroupReceiptPdfItems;
  initialServiceAllocations?: ReceiptServiceAllocationLine[];
  serviceAllocationsEnabled?: boolean;
  operatorCreditEnabled?: boolean;

  onSubmit: (payload: ReceiptPayload) => Promise<SubmitResult> | SubmitResult;
  onCancel?: () => void;

  enableAttachAction?: boolean;
  searchReceipts?: (q: string) => Promise<AttachableReceiptOption[]>;
  onAttachExisting?: (args: {
    id_receipt: number;
    contextId: number;
    serviceIds: number[];
  }) => Promise<void> | void;
}

async function safeJson<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const normalizeInitialGroupReceiptPdfItems = (
  raw: InitialGroupReceiptPdfItems | undefined,
) => {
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
};

export default function GroupReceiptForm({
  token,
  groupId,
  groupPassengerId = null,
  requireServiceSelection = true,
  editingReceiptId = null,
  isFormVisible,
  setIsFormVisible,
  contextId,
  allowAgency = true,
  searchContexts,
  loadServicesForContext,
  servicesCacheScope,
  initialServiceIds = [],
  initialConcept = "",
  initialAmount,
  initialAmountWords = "",
  initialPaymentDescription = "",
  initialFeeAmount,
  initialIssueDate = null,
  initialBaseAmount = null,
  initialBaseCurrency = null,
  initialCounterAmount = null,
  initialCounterCurrency = null,
  initialCurrency,
  initialPaymentMethodId = null,
  initialFinanceAccountId = null,
  initialClientIds = [],
  lockClientSelection = false,
  lockedClientLabel = null,
  initialPayments = [],
  initialPdfItems = null,
  initialServiceAllocations = [],
  serviceAllocationsEnabled = false,
  operatorCreditEnabled = !editingReceiptId,
  onSubmit,
  onCancel,
  enableAttachAction = false,
  searchReceipts,
  onAttachExisting,
}: ReceiptFormProps) {
  /* ===== Visibilidad ===== */
  const [internalVisible, setInternalVisible] = useState(false);
  const visible = isFormVisible ?? internalVisible;
  const setVisible = (v: boolean) =>
    setIsFormVisible ? setIsFormVisible(v) : setInternalVisible(v);

  /* ===== Acción ===== */
  const [action, setAction] = useState<"create" | "attach">("create");
  const attachEnabled = !!enableAttachAction;

  /* ===== Picks ===== */
  const {
    loading: loadingPicks,
    paymentMethods,
    accounts,
    currencies,
  } = useFinancePicks(token);

  const paymentMethodsTyped: FinancePaymentMethod[] = paymentMethods;
  const accountsTyped: FinanceAccount[] = accounts;
  const currenciesTyped: FinanceCurrency[] = currencies;

  const creditMethodId = paymentMethodsTyped.find((method) =>
    isOperatorCreditMethodName(method.name),
  )?.id_method ?? VIRTUAL_CREDIT_METHOD_ID;
  const savedCreditMethodIds = useMemo(() => new Set(initialPayments.flatMap((line) =>
    line.credit_account_id && line.payment_method_id != null ? [line.payment_method_id] : [],
  )), [initialPayments]);
  const isCreditMethod = useCallback((methodId: number | null) =>
    methodId === VIRTUAL_CREDIT_METHOD_ID || methodId === creditMethodId ||
    (methodId != null && savedCreditMethodIds.has(methodId)), [creditMethodId, savedCreditMethodIds]);
  const paymentMethodsUi = useMemo(() => {
    const methods = paymentMethodsTyped.filter((method) =>
      !isCreditMethod(method.id_method) || (method.id_method === creditMethodId &&
        (operatorCreditEnabled || initialPayments.some((line) => line.payment_method_id === method.id_method))),
    );
    const retainedCreditMethodIds = new Set([...savedCreditMethodIds].filter((id) => id !== creditMethodId));
    if (
      initialPayments.some((line) => line.payment_method_id === VIRTUAL_CREDIT_METHOD_ID) ||
      (operatorCreditEnabled && creditMethodId === VIRTUAL_CREDIT_METHOD_ID)
    ) {
      retainedCreditMethodIds.add(VIRTUAL_CREDIT_METHOD_ID);
    }
    return [
      ...Array.from(retainedCreditMethodIds, (id) => ({
        id_method: id, name: CREDIT_METHOD, requires_account: false, enabled: true,
      })),
      ...methods,
    ];
  }, [paymentMethodsTyped, creditMethodId, initialPayments, isCreditMethod, operatorCreditEnabled, savedCreditMethodIds]);

  /* ===== Mode ===== */
  const forcedContextMode = !!contextId;
  const [mode, setMode] = useState<Mode>(
    forcedContextMode ? "context" : "agency",
  );

  useEffect(() => {
    if (forcedContextMode) setMode("context");
  }, [forcedContextMode]);

  useEffect(() => {
    if (action === "attach") setMode("context");
  }, [action]);

  const canToggleAgency =
    !forcedContextMode && allowAgency && action !== "attach";

  /* ===== Context ===== */
  const [selectedContextId, setSelectedContextId] = useState<number | null>(
    contextId ?? null,
  );

  const contextSearchEnabled = !forcedContextMode && mode === "context";
  const { contextQuery, setContextQuery, contextOptions, loadingContexts } =
    useGroupContextSearch({
      enabled: contextSearchEnabled,
      searchContexts,
    });

  /* ===== Services ===== */
  const { services, loadingServices } = useServicesForGroupContext({
    contextId: selectedContextId,
    loadServicesForContext,
    enabled: visible && mode === "context",
    cacheScope: servicesCacheScope,
  });

  const [selectedServiceIds, setSelectedServiceIds] =
    useState<number[]>(initialServiceIds);

  useEffect(() => {
    setSelectedServiceIds((prev) =>
      prev.filter((id) => services.some((s) => s.id_service === id)),
    );
  }, [services]);

  const allContextServiceIds = useMemo(
    () => services.map((s) => s.id_service),
    [services],
  );

  const serviceIdsForContext = useMemo(() => {
    if (mode !== "context" || !selectedContextId) return selectedServiceIds;
    if (selectedServiceIds.length > 0) return selectedServiceIds;
    return allContextServiceIds;
  }, [mode, selectedContextId, selectedServiceIds, allContextServiceIds]);

  const userSelectedServices = useMemo(
    () => services.filter((s) => selectedServiceIds.includes(s.id_service)),
    [services, selectedServiceIds],
  );

  const selectedServices = useMemo(
    () => services.filter((s) => serviceIdsForContext.includes(s.id_service)),
    [services, serviceIdsForContext],
  );

  const serviceAdjustment = useManualServiceAllocations(
    selectedServices,
    initialServiceAllocations,
  );
  const showServiceAllocationSection =
    !editingReceiptId || serviceAllocationsEnabled;

  const selectedContextDisplayId = useMemo(() => {
    if (!selectedContextId) return null;
    const opt = contextOptions.find(
      (item) => item.id_context === selectedContextId,
    );
    return opt?.agency_context_id ?? null;
  }, [contextOptions, selectedContextId]);

  const lockedCurrency = useMemo(() => {
    if (!userSelectedServices.length) return null;
    return userSelectedServices[0].currency;
  }, [userSelectedServices]);

  useEffect(() => {
    if (userSelectedServices.length <= 1) return;
    const first = userSelectedServices[0].currency;
    if (!userSelectedServices.every((s) => s.currency === first)) {
      setSelectedServiceIds(
        userSelectedServices
          .filter((s) => s.currency === first)
          .map((s) => s.id_service),
      );
    }
  }, [userSelectedServices]);

  const toggleService = (svc: ServiceLite) => {
    if (lockedCurrency && svc.currency !== lockedCurrency) return;
    setSelectedServiceIds((prev) =>
      prev.includes(svc.id_service)
        ? prev.filter((id) => id !== svc.id_service)
        : [...prev, svc.id_service],
    );
  };

  const clearContextSelection = () => {
    setSelectedContextId(null);
    setSelectedServiceIds([]);
  };

  /* ===== Concepto ===== */
  const [concept, setConcept] = useState(initialConcept);
  const [issueDate, setIssueDate] = useState<string>(() => {
    const normalized = toInputDate(initialIssueDate);
    return normalized || todayInput();
  });

  /* ===== Moneda base de referencia (cuando no hay pagos cargados) ===== */

  const [freeCurrency, setFreeCurrency] = useState<CurrencyCode>(
    initialCurrency || "ARS",
  );
  const [currencyTouched, setCurrencyTouched] = useState(
    Boolean(initialCurrency),
  );

  useEffect(() => {
    if (lockedCurrency) return;
    if (currencyTouched) return;
    if (!currenciesTyped.length) return;
    const firstEnabled = currenciesTyped.find((c) => c.enabled)?.code || "ARS";
    setFreeCurrency(firstEnabled);
  }, [currenciesTyped, lockedCurrency, currencyTouched]);

  useEffect(() => {
    if (!lockedCurrency) return;
    if (currencyTouched) return;
    setFreeCurrency(lockedCurrency);
  }, [lockedCurrency, currencyTouched]);

  const defaultCurrency: CurrencyCode = freeCurrency;

  const suggestions = useMemo(() => {
    if (!selectedServices.length) return null;
    const currenciesInSelection = new Set(
      selectedServices.map((s) =>
        normalizeCurrencyCodeLoose(s.currency || "ARS"),
      ),
    );
    if (currenciesInSelection.size > 1) return null;

    const base = selectedServices.reduce(
      (acc, s) => acc + (s.sale_price ?? 0),
      0,
    );
    const fee = selectedServices.reduce(
      (acc, s) => acc + (s.card_interest ?? 0),
      0,
    );
    const total = base + fee;
    if (base <= 0 && fee <= 0) return null;
    return {
      base: base > 0 ? base : null,
      fee: fee > 0 ? fee : null,
      total: total > 0 ? total : null,
    };
  }, [selectedServices]);

  /* ===== Payments (múltiples líneas) ===== */
  const [paymentLines, setPaymentLines] = useState<PaymentDraft[]>(() => {
    if (Array.isArray(initialPayments) && initialPayments.length > 0) {
      const hasPerLineFee = initialPayments.some(
        (p) =>
          p.fee_mode === "FIXED" ||
          p.fee_mode === "PERCENT" ||
          (typeof p.fee_amount === "number" && p.fee_amount > 0),
      );
      return initialPayments.map((p, idx) => ({
        key: uid(),
        amount: p.amount != null ? String(p.amount) : "",
        payment_method_id:
          p.payment_method_id != null ? Number(p.payment_method_id) : null,
        account_id: p.account_id ?? null,
        payment_currency: normalizeCurrencyCodeLoose(
          p.payment_currency ??
            initialCurrency ??
            initialBaseCurrency ??
            lockedCurrency ??
            "ARS",
        ),
        fee_mode:
          p.fee_mode === "FIXED" || p.fee_mode === "PERCENT"
            ? p.fee_mode
            : Number(p.fee_amount) > 0
              ? "FIXED"
              : !hasPerLineFee &&
                  idx === 0 &&
                  initialFeeAmount != null &&
                  initialFeeAmount > 0
                ? "FIXED"
                : "NONE",
        fee_value:
          p.fee_mode === "FIXED" || p.fee_mode === "PERCENT"
            ? String(p.fee_value ?? 0)
            : Number(p.fee_amount) > 0
              ? String(p.fee_amount)
              : !hasPerLineFee &&
                  idx === 0 &&
                  initialFeeAmount != null &&
                  initialFeeAmount > 0
                ? String(initialFeeAmount)
                : "",
        fee_label: normalizeReceiptAdjustmentLabel(
          p.fee_label ?? DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
        ),
        operator_id: p.operator_id ?? null,
        credit_account_id: p.credit_account_id ?? null,
      }));
    }

    return [
      {
        key: uid(),
        amount: initialAmount != null ? String(initialAmount) : "",
        payment_method_id: initialPaymentMethodId ?? null,
        account_id: initialFinanceAccountId ?? null,
        payment_currency: normalizeCurrencyCodeLoose(
          initialCurrency || initialBaseCurrency || lockedCurrency || "ARS",
        ),
        fee_mode:
          initialFeeAmount != null && initialFeeAmount > 0 ? "FIXED" : "NONE",
        fee_value:
          initialFeeAmount != null && initialFeeAmount > 0
            ? String(initialFeeAmount)
            : "",
        fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
        operator_id: null,
        credit_account_id: null,
      },
    ];
  });

  const paymentsTotalNum = useMemo(() => {
    return paymentLines.reduce(
      (acc, l) => acc + (parseAmountInput(l.amount) ?? 0),
      0,
    );
  }, [paymentLines]);

  const paymentLineFeeByKey = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const line of paymentLines) {
      acc[line.key] = calcPaymentLineFee(line);
    }
    return acc;
  }, [paymentLines]);

  const paymentLineImpactByKey = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const line of paymentLines) {
      const amount = parseAmountInput(line.amount) ?? 0;
      const fee = paymentLineFeeByKey[line.key] ?? calcPaymentLineFee(line);
      acc[line.key] = round2(Math.max(0, amount) + Math.max(0, fee));
    }
    return acc;
  }, [paymentLines, paymentLineFeeByKey]);

  const paymentsAmountByCurrency = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const line of paymentLines) {
      const amount = parseAmountInput(line.amount) ?? 0;
      if (amount <= 0) continue;
      const currency = normalizeCurrencyCodeLoose(line.payment_currency);
      acc[currency] = round2((acc[currency] || 0) + amount);
    }
    return acc;
  }, [paymentLines]);

  const paymentsFeeByCurrency = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const line of paymentLines) {
      const fee = paymentLineFeeByKey[line.key] ?? calcPaymentLineFee(line);
      if (fee <= 0) continue;
      const currency = normalizeCurrencyCodeLoose(line.payment_currency);
      acc[currency] = round2((acc[currency] || 0) + fee);
    }
    return acc;
  }, [paymentLines, paymentLineFeeByKey]);

  const amountReceived = useMemo(
    () => formatCurrencyBreakdown(paymentsAmountByCurrency),
    [paymentsAmountByCurrency],
  );

  const feeAmount = useMemo(
    () => formatCurrencyBreakdown(paymentsFeeByCurrency),
    [paymentsFeeByCurrency],
  );

  const clientTotalByCurrency = useMemo(() => {
    const acc: Record<string, number> = {};
    const currencies = new Set([
      ...Object.keys(paymentsAmountByCurrency),
      ...Object.keys(paymentsFeeByCurrency),
    ]);
    for (const currency of currencies) {
      const total =
        (paymentsAmountByCurrency[currency] || 0) +
        (paymentsFeeByCurrency[currency] || 0);
      if (total <= 0) continue;
      acc[currency] = round2(total);
    }
    return acc;
  }, [paymentsAmountByCurrency, paymentsFeeByCurrency]);

  const paymentsFeeTotalNum = useMemo(() => {
    return round2(
      Object.values(paymentLineFeeByKey).reduce((acc, fee) => acc + fee, 0),
    );
  }, [paymentLineFeeByKey]);

  const paymentCurrenciesInUse = useMemo(() => {
    const set = new Set<string>();
    for (const line of paymentLines) {
      const amount = parseAmountInput(line.amount) ?? 0;
      if (amount <= 0) continue;
      set.add(normalizeCurrencyCodeLoose(line.payment_currency));
    }
    return Array.from(set);
  }, [paymentLines]);

  const hasMixedPaymentCurrencies = paymentCurrenciesInUse.length > 1;
  const effectiveCurrency: CurrencyCode =
    paymentCurrenciesInUse[0] || defaultCurrency;
  const currencyOverride =
    lockedCurrency != null &&
    (hasMixedPaymentCurrencies || effectiveCurrency !== lockedCurrency);

  const addPaymentLine = () => {
    setPaymentLines((prev) => [
      ...prev,
      {
        key: uid(),
        amount: "",
        payment_method_id: null,
        account_id: null,
        payment_currency: normalizeCurrencyCodeLoose(
          freeCurrency || lockedCurrency || "ARS",
        ),
        fee_mode: "NONE",
        fee_value: "",
        fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
        operator_id: null,
        credit_account_id: null,
      },
    ]);
  };

  const removePaymentLine = (key: string) => {
    setPaymentLines((prev) =>
      prev.length <= 1 ? prev : prev.filter((l) => l.key !== key),
    );
  };

  const setPaymentLineAmount = (key: string, v: string) => {
    setPaymentLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, amount: v } : l)),
    );
  };

  const setPaymentLineCurrency = (key: string, currencyCode: string) => {
    const nextCurrency = normalizeCurrencyCodeLoose(currencyCode);
    setPaymentLines((prev) =>
      prev.map((l) =>
        l.key === key && l.payment_currency !== nextCurrency
          ? { ...l, payment_currency: nextCurrency, credit_account_id: null }
          : l,
      ),
    );
    setFreeCurrency(nextCurrency);
    setCurrencyTouched(true);
  };

  const setPaymentLineFeeMode = (
    key: string,
    mode: "NONE" | ReceiptPaymentFeeMode,
  ) => {
    setPaymentLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              fee_mode: mode,
              fee_value: mode === "NONE" ? "" : l.fee_value || "",
              fee_label:
                mode === "NONE"
                  ? l.fee_label || DEFAULT_RECEIPT_ADJUSTMENT_LABEL
                  : normalizeReceiptAdjustmentLabel(l.fee_label),
            }
          : l,
      ),
    );
  };

  const setPaymentLineFeeValue = (key: string, value: string) => {
    setPaymentLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, fee_value: value } : l)),
    );
  };

  const setPaymentLineFeeLabel = (key: string, value: string) => {
    setPaymentLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? { ...l, fee_label: normalizeReceiptAdjustmentLabel(value) }
          : l,
      ),
    );
  };

  /* ===== Credit accounts (cache por operador) ===== */
  const [creditAccountsByOperator, setCreditAccountsByOperator] = useState<
    Record<number, CreditAccountOption[]>
  >({});
  const [loadingCreditAccountsByOperator, setLoadingCreditAccountsByOperator] =
    useState<Record<number, boolean>>({});

  const creditAccountRequests = useRef(new Map<number, Promise<CreditAccountOption[]>>());

  useEffect(() => {
    creditAccountRequests.current = new Map();
    setCreditAccountsByOperator({});
    setLoadingCreditAccountsByOperator({});
  }, [token]);

  const fetchCreditAccountsForOperator = useCallback((operatorId: number) => {
    if (!token) return Promise.resolve([]);
    const pending = creditAccountRequests.current;
    const cached = pending.get(operatorId);
    if (cached) return cached;

    setLoadingCreditAccountsByOperator((byOperator) => ({ ...byOperator, [operatorId]: true }));
    const request = (async () => {
      const qs = new URLSearchParams({ operator_id: String(operatorId), enabled: "true", take: "100" });
      const items: CreditAccountOption[] = [];
      do {
        const res = await authFetch(
          `${CREDIT_ACCOUNTS_ENDPOINT}?${qs.toString()}`,
          { cache: "no-store" },
          token,
        );
        const data = await safeJson<{
          items?: Array<{ id_credit_account: number; currency: string }>;
          nextCursor?: number | null;
          error?: string;
        }>(res);
        if (!res.ok) throw new Error(data?.error || "No se pudieron cargar las cuentas crédito.");
        for (const account of data?.items ?? []) {
          items.push({
            id_credit_account: account.id_credit_account,
            name: `Cuenta Nº ${account.id_credit_account}`,
            currency: account.currency,
          });
        }
        if (!data?.nextCursor) break;
        qs.set("cursor", String(data.nextCursor));
      } while (true);
      if (pending === creditAccountRequests.current) {
        setCreditAccountsByOperator((byOperator) => ({ ...byOperator, [operatorId]: items }));
      }
      return items;
    })().catch((err) => {
      pending.delete(operatorId);
      if (pending === creditAccountRequests.current) {
        toast.error(err instanceof Error ? err.message : "No se pudieron cargar las cuentas crédito.");
      }
      return [];
    }).finally(() => {
      if (pending === creditAccountRequests.current) {
        setLoadingCreditAccountsByOperator((byOperator) => ({ ...byOperator, [operatorId]: false }));
      }
    });
    pending.set(operatorId, request);
    return request;
  }, [token]);

  const creditOperators = [...new Set(paymentLines.flatMap(({ operator_id }) => operator_id ? [operator_id] : []))]
    .sort((a, b) => a - b).join(",");
  useEffect(() => {
    if (!visible || !operatorCreditEnabled || !creditOperators) return;
    for (const id of creditOperators.split(",")) void fetchCreditAccountsForOperator(Number(id));
  }, [visible, creditOperators, operatorCreditEnabled, fetchCreditAccountsForOperator]);

  const creditAccountsForLine = (line: PaymentDraft) => {
    const currency = normalizeCurrencyCodeLoose(line.payment_currency || effectiveCurrency);
    return (creditAccountsByOperator[line.operator_id ?? 0] ?? []).filter(
      (account) => account.currency === currency,
    );
  };

  const setPaymentLineMethod = (key: string, methodId: number | null) => {
    const method = paymentMethodsUi.find((m) => m.id_method === methodId);
    const isCredit = isCreditMethod(methodId);

    setPaymentLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;

        if (isCredit) {
          return {
            ...l,
            payment_method_id: methodId,
            account_id: null,
            // operator_id y credit_account_id se eligen a mano
          };
        }

        // no crédito: limpiar campos de crédito
        if (!method?.requires_account) {
          return {
            ...l,
            payment_method_id: methodId,
            account_id: null,
            operator_id: null,
            credit_account_id: null,
          };
        }

        return {
          ...l,
          payment_method_id: methodId,
          operator_id: null,
          credit_account_id: null,
        };
      }),
    );
  };

  const setPaymentLineAccount = (key: string, accountId: number | null) => {
    setPaymentLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, account_id: accountId } : l)),
    );
  };

  const setPaymentLineCreditAccount = (
    key: string,
    creditAccountId: number | null,
  ) => {
    setPaymentLines((prev) =>
      prev.map((l) =>
        l.key === key ? { ...l, credit_account_id: creditAccountId } : l,
      ),
    );
  };

  const setPaymentLineOperator = (key: string, operatorId: number | null) => {
    setPaymentLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? { ...l, operator_id: operatorId, credit_account_id: null }
          : l,
      ),
    );

  };

  // aplicar sugeridos: ajusta la ÚLTIMA línea para que el total matchee
  const applySuggestedAmounts = () => {
    if (!suggestions) return;

    if (currencyOverride && lockedCurrency) {
      if (suggestions.base != null) {
        setBaseAmount(
          formatMoneyInput(
            String(suggestions.base),
            baseCurrency || lockedCurrency || freeCurrency || "ARS",
          ),
        );
      }
      if (!baseCurrency) setBaseCurrency(lockedCurrency);
      return;
    }

    if (suggestions.base == null) return;
    const target = suggestions.base;

    setPaymentLines((prev) => {
      if (!prev.length) {
        return [
          {
            key: uid(),
            amount: formatMoneyInput(
              String(target),
              freeCurrency || lockedCurrency || "ARS",
            ),
            payment_method_id: null,
            account_id: null,
            payment_currency: normalizeCurrencyCodeLoose(
              freeCurrency || lockedCurrency || "ARS",
            ),
            fee_mode: "NONE",
            fee_value: "",
            fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
            operator_id: null,
            credit_account_id: null,
          },
        ];
      }
      const lastIdx = prev.length - 1;
      const sumExceptLast = prev
        .slice(0, lastIdx)
        .reduce((acc, l) => acc + (parseAmountInput(l.amount) ?? 0), 0);
      const nextLast = Math.max(0, target - sumExceptLast);

      const next = [...prev];
      const lineCurrency =
        next[lastIdx].payment_currency ||
        freeCurrency ||
        lockedCurrency ||
        "ARS";
      next[lastIdx] = {
        ...next[lastIdx],
        amount: formatMoneyInput(String(nextLast), lineCurrency),
        ...(suggestions.fee != null
          ? {
              fee_mode: "FIXED" as const,
              fee_value: formatMoneyInput(
                String(suggestions.fee),
                lineCurrency,
              ),
              fee_label:
                next[lastIdx].fee_label || DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
            }
          : {}),
      };
      return next;
    });
  };

  const clientTotal = useMemo(() => {
    const byPayments = formatCurrencyBreakdown(clientTotalByCurrency);
    if (byPayments) return byPayments;
    if (currencyOverride) return "";

    const base = suggestions?.base ?? null;
    const fee = suggestions?.fee ?? null;
    if (base === null && fee === null) return "";
    const total = (base ?? 0) + (fee ?? 0);
    if (!total || total <= 0) return "";
    return formatCurrencyMoney(
      total,
      lockedCurrency || defaultCurrency || "ARS",
    );
  }, [
    clientTotalByCurrency,
    suggestions,
    currencyOverride,
    lockedCurrency,
    defaultCurrency,
  ]);

  /* ===== Detalle de pago para PDF ===== */
  const initialPdfItemsPayload = useMemo(
    () => normalizeInitialGroupReceiptPdfItems(initialPdfItems),
    [initialPdfItems],
  );
  const [paymentDescription, setPaymentDescriptionState] = useState(
    initialPaymentDescription,
  );
  const [paymentDescriptionDirty, setPaymentDescriptionDirty] = useState(
    Boolean(initialPaymentDescription),
  );
  const [manualPdfItemsEnabled, setManualPdfItemsEnabled] = useState(
    initialPdfItemsPayload.enabled,
  );
  const [manualPdfItems, setManualPdfItems] = useState<ManualPdfItemDraft[]>(
    () =>
      initialPdfItemsPayload.items.map((item) => ({
        key: uid(),
        description: item.description,
        date_label: item.date_label || "",
      })),
  );
  const [manualPdfFreeText, setManualPdfFreeText] = useState(
    initialPdfItemsPayload.freeText,
  );

  const handlePaymentDescriptionChange = useCallback((v: string) => {
    setPaymentDescriptionState(v);
    setPaymentDescriptionDirty(true);
  }, []);
  const addManualPdfItem = useCallback(() => {
    setManualPdfItems((prev) => [
      ...prev,
      { key: uid(), description: "", date_label: "" },
    ]);
  }, []);
  const removeManualPdfItem = useCallback((key: string) => {
    setManualPdfItems((prev) => prev.filter((item) => item.key !== key));
  }, []);
  const setManualPdfItemDescription = useCallback(
    (key: string, value: string) => {
      setManualPdfItems((prev) =>
        prev.map((item) =>
          item.key === key ? { ...item, description: value } : item,
        ),
      );
    },
    [],
  );
  const setManualPdfItemDateLabel = useCallback(
    (key: string, value: string) => {
      setManualPdfItems((prev) =>
        prev.map((item) =>
          item.key === key ? { ...item, date_label: value } : item,
        ),
      );
    },
    [],
  );
  const normalizedManualPdfItems = useMemo(
    () =>
      normalizeReceiptPdfManualItems(
        manualPdfItems.map((item) => ({
          description: item.description,
          date_label: item.date_label,
        })),
      ),
    [manualPdfItems],
  );

  const getFilteredAccountsByCurrency = useCallback(
    (currencyCode: string) =>
      filterAccountsByCurrency({
        accounts: accountsTyped,
        currencies: currenciesTyped,
        effectiveCurrency: currencyCode,
        enabled: true,
      }),
    [accountsTyped, currenciesTyped],
  );

  const [operators, setOperators] = useState<OperatorLite[]>([]);

  useEffect(() => {
    if (!token) {
      setOperators([]);
      return;
    }

    const ac = new AbortController();

    (async () => {
      try {
        const profileRes = await authFetch(
          "/api/user/profile",
          { cache: "no-store", signal: ac.signal },
          token,
        );
        const profileJson = await safeJson<{ id_agency?: number }>(profileRes);
        const ag = profileJson?.id_agency ?? null;

        if (ag == null) {
          setOperators([]);
          return;
        }

        const opsRes = await authFetch(
          `/api/operators?agencyId=${ag}`,
          { cache: "no-store", signal: ac.signal },
          token,
        );

        if (!opsRes.ok) {
          setOperators([]);
          return;
        }

        const opsJson = (await safeJson<OperatorLite[]>(opsRes)) ?? [];
        setOperators(
          opsJson
            .filter((o) => o && typeof o.id_operator === "number")
            .sort((a, b) => (a.name || "").localeCompare(b.name || "", "es")),
        );
      } catch (err) {
        if ((err as { name?: string })?.name !== "AbortError") {
          setOperators([]);
        }
      }
    })();

    return () => ac.abort();
  }, [token]);

  const paymentSummary = useMemo(() => {
    const lines: {
      label: string;
      amount: number;
      fee: number;
      currency: string;
    }[] = [];

    for (const l of paymentLines) {
      const amt = parseAmountInput(l.amount);
      if (!amt || amt <= 0) continue;

      const isCredit =
        isCreditMethod(l.payment_method_id);

      const m = paymentMethodsUi.find(
        (pm) => pm.id_method === l.payment_method_id,
      );
      const mName = isCredit ? CREDIT_METHOD : m?.name || "Método";

      const lineCurrency = normalizeCurrencyCodeLoose(
        l.payment_currency || effectiveCurrency,
      );
      const lineFee = paymentLineFeeByKey[l.key] ?? calcPaymentLineFee(l);

      lines.push({
        label: mName,
        amount: amt,
        fee: lineFee,
        currency: lineCurrency,
      });
    }

    if (!lines.length) return "";

    const fmt = (value: number) =>
      value.toLocaleString("es-AR", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

    const parts = lines.map((line) =>
      line.fee > 0
        ? `${line.label}: ${fmt(line.amount + line.fee)} ${line.currency} (CF ${fmt(line.fee)})`
        : `${line.label}: ${fmt(line.amount)} ${line.currency}`,
    );

    return parts.join(" + ");
  }, [
    paymentLines,
    paymentMethodsUi,
    effectiveCurrency,
    paymentLineFeeByKey,
    isCreditMethod,
  ]);

  /* ===== Conversión (opcional) ===== */
  const [conversionEnabled, setConversionEnabled] = useState(
    Boolean(
      initialBaseAmount != null ||
        initialBaseCurrency ||
        initialCounterAmount != null ||
        initialCounterCurrency,
    ),
  );
  const [baseAmount, setBaseAmount] = useState(
    initialBaseAmount != null ? String(initialBaseAmount) : "",
  );
  const [baseCurrency, setBaseCurrency] = useState(
    initialBaseCurrency ? String(initialBaseCurrency) : "",
  );
  const [counterAmount, setCounterAmount] = useState(
    initialCounterAmount != null ? String(initialCounterAmount) : "",
  );
  const [counterCurrency, setCounterCurrency] = useState(
    initialCounterCurrency ? String(initialCounterCurrency) : "",
  );

  const toNum = useCallback((v: number | string | null | undefined) => {
    const n = typeof v === "number" ? v : Number(v ?? NaN);
    return Number.isFinite(n) ? n : 0;
  }, []);

  const formatDebtLabel = useCallback((value: number, currency: string) => {
    const safe = Number.isFinite(value) ? value : 0;
    const num = new Intl.NumberFormat("es-AR", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(safe);
    return currency === "ARS" ? `$ ${num}` : `${num} ${currency}`;
  }, []);

  const [contextReceipts, setContextReceipts] = useState<ReceiptForDebt[]>([]);
  const [contextReceiptsLoaded, setContextReceiptsLoaded] = useState(false);

  useEffect(() => {
    if (!token || !selectedContextId || mode !== "context") {
      setContextReceipts([]);
      setContextReceiptsLoaded(false);
      return;
    }
    if (groupId && !groupPassengerId) {
      setContextReceipts([]);
      setContextReceiptsLoaded(true);
      return;
    }

    const ac = new AbortController();
    let alive = true;
    setContextReceiptsLoaded(false);

    (async () => {
      try {
        const useGroupReceipts = Boolean(groupId && groupPassengerId);
        const endpoint = useGroupReceipts
          ? `/api/groups/${encodeURIComponent(groupId as string)}/finance/receipts?passengerId=${groupPassengerId}`
          : `/api/receipts?contextId=${selectedContextId}&bookingId=${selectedContextId}`;
        const res = await authFetch(
          endpoint,
          { cache: "no-store", signal: ac.signal },
          token,
        );
        if (!res.ok) throw new Error("fetch failed");
        const json = await safeJson<unknown>(res);
        const list = asArray<ReceiptForDebt>(json).filter((receipt) => {
          if (!editingReceiptId) return true;
          const receiptId = Number(
            (receipt as { id_receipt?: unknown }).id_receipt ?? NaN,
          );
          return !Number.isFinite(receiptId) || receiptId !== editingReceiptId;
        });
        if (alive) setContextReceipts(list);
      } catch {
        if (alive) setContextReceipts([]);
      } finally {
        if (alive) setContextReceiptsLoaded(true);
      }
    })();

    return () => {
      alive = false;
      ac.abort();
    };
  }, [
    editingReceiptId,
    groupId,
    groupPassengerId,
    mode,
    selectedContextId,
    token,
  ]);

  const relevantReceipts = useMemo(() => {
    if (!contextReceipts.length || !serviceIdsForContext.length) return [];
    const svcSet = new Set(serviceIdsForContext);
    return contextReceipts.filter((r) => {
      const ids = Array.isArray(r.serviceIds) ? r.serviceIds : [];
      if (!ids.length) return true;
      return ids.some((id) => svcSet.has(id));
    });
  }, [contextReceipts, serviceIdsForContext]);

  const serviceById = useMemo(() => {
    const out = new Map<number, ServiceLite>();
    services.forEach((service) => {
      out.set(service.id_service, service);
    });
    return out;
  }, [services]);

  const serviceDisabledReasons = useMemo(() => {
    if (!contextReceiptsLoaded || mode !== "context" || services.length === 0) {
      return {} as Record<number, string>;
    }

    const paidByServiceId: Record<number, number> = {};
    contextReceipts.forEach((receipt) => {
      if (receipt.service_allocations?.length) {
        for (const allocation of receipt.service_allocations) {
          const service = serviceById.get(allocation.service_id);
          if (
            !service ||
            normalizeCurrencyCodeLoose(service.currency) !==
              normalizeCurrencyCodeLoose(allocation.service_currency)
          )
            continue;
          paidByServiceId[allocation.service_id] =
            (paidByServiceId[allocation.service_id] || 0) +
            Number(allocation.amount_service);
        }
        return;
      }
      if (receipt.service_allocations_enabled) return;
      const refs = Array.isArray(receipt.serviceIds)
        ? Array.from(
            new Set(
              receipt.serviceIds
                .map((value) => Number(value))
                .filter((value) => Number.isFinite(value) && value > 0),
            ),
          )
        : [];
      if (refs.length !== 1) return;
      const serviceId = refs[0];
      const service = serviceById.get(serviceId);
      if (!service) return;

      const serviceCurrency = normalizeCurrencyCodeLoose(
        service.currency || "ARS",
      );
      const baseCur = receipt.base_currency
        ? normalizeCurrencyCodeLoose(String(receipt.base_currency))
        : null;
      const baseVal = toNum(receipt.base_amount ?? 0);
      const amountCur = receipt.amount_currency
        ? normalizeCurrencyCodeLoose(String(receipt.amount_currency))
        : null;
      const amountVal = toNum(receipt.amount ?? 0);
      const feeVal = toNum(receipt.payment_fee_amount ?? 0);

      let credited = 0;
      if (baseCur && baseCur === serviceCurrency && baseVal > 0) {
        credited = baseVal + (amountCur === baseCur ? feeVal : 0);
      } else if (amountCur === serviceCurrency) {
        credited = amountVal + feeVal;
      }
      if (credited <= 0) return;
      paidByServiceId[serviceId] = (paidByServiceId[serviceId] || 0) + credited;
    });

    const reasons: Record<number, string> = {};
    services.forEach((service) => {
      const sale = toNum(service.sale_price);
      const split =
        toNum(service.taxableCardInterest) + toNum(service.vatOnCardInterest);
      const interest = split > 0 ? split : toNum(service.card_interest);
      const total = sale + interest;
      if (total <= 0) return;

      const paid = paidByServiceId[service.id_service] || 0;
      const remaining = total - paid;
      if (remaining <= DEBT_TOLERANCE) {
        reasons[service.id_service] = "Servicio saldado";
      }
    });

    return reasons;
  }, [
    contextReceiptsLoaded,
    mode,
    services,
    contextReceipts,
    serviceById,
    toNum,
  ]);

  const salesByCurrency = useMemo(() => {
    return selectedServices.reduce<Record<string, number>>((acc, s) => {
      const cur = normalizeCurrencyCodeLoose(s.currency || "ARS");
      const sale = toNum(s.sale_price);
      const split = toNum(s.taxableCardInterest) + toNum(s.vatOnCardInterest);
      const interest = split > 0 ? split : toNum(s.card_interest);
      const total = sale + interest;
      if (total) acc[cur] = (acc[cur] || 0) + total;
      return acc;
    }, {});
  }, [selectedServices, toNum]);

  const paidByCurrency = useMemo(() => {
    return relevantReceipts.reduce<Record<string, number>>((acc, receipt) => {
      addReceiptToPaidByCurrency(acc, receipt);
      return acc;
    }, {});
  }, [relevantReceipts]);

  const currentPaidByCurrency = useMemo(() => {
    const acc: Record<string, number> = {};
    const baseVal = parseAmountInput(baseAmount);
    const baseCur = baseCurrency
      ? normalizeCurrencyCodeLoose(baseCurrency)
      : null;

    if (conversionEnabled && baseCur && baseVal != null && baseVal > 0) {
      const feeInBaseCurrency = paymentsFeeByCurrency[baseCur] || 0;
      const val = round2(baseVal + feeInBaseCurrency);
      if (val > 0) acc[baseCur] = val;
      return acc;
    }

    for (const line of paymentLines) {
      const amountVal = parseAmountInput(line.amount) ?? 0;
      if (amountVal <= 0) continue;
      const lineCurrency = normalizeCurrencyCodeLoose(
        line.payment_currency || effectiveCurrency || "ARS",
      );
      const lineFee = paymentLineFeeByKey[line.key] ?? calcPaymentLineFee(line);
      const totalLine = amountVal + Math.max(0, lineFee);
      if (totalLine <= 0) continue;
      acc[lineCurrency] = round2((acc[lineCurrency] || 0) + totalLine);
    }

    return acc;
  }, [
    baseAmount,
    baseCurrency,
    conversionEnabled,
    paymentLines,
    paymentLineFeeByKey,
    paymentsFeeByCurrency,
    effectiveCurrency,
  ]);

  const allocationReceiptBudget = {
    amount: paymentLines.reduce(
      (sum, line) => sum + (parseAmountInput(line.amount) || 0),
      0,
    ),
    amount_currency: effectiveCurrency,
    payment_fee_amount: Object.values(paymentLineFeeByKey).reduce(
      (sum, fee) => sum + fee,
      0,
    ),
    base_amount: conversionEnabled ? parseAmountInput(baseAmount) : null,
    base_currency: conversionEnabled ? baseCurrency : null,
    payments: paymentLines.map((line) => ({
      amount: parseAmountInput(line.amount) || 0,
      payment_currency: line.payment_currency,
      fee_amount: paymentLineFeeByKey[line.key] || 0,
    })),
  };
  const paymentAvailableForAllocationByCurrency =
    buildServiceAllocationAvailabilityByCurrency(allocationReceiptBudget);

  const debtByCurrency = useMemo(() => {
    const acc: Record<string, number> = {};
    const currencies = new Set([
      ...Object.keys(salesByCurrency),
      ...Object.keys(paidByCurrency),
      ...Object.keys(currentPaidByCurrency),
    ]);
    currencies.forEach((cur) => {
      const sale = salesByCurrency[cur] || 0;
      const paid =
        (paidByCurrency[cur] || 0) + (currentPaidByCurrency[cur] || 0);
      acc[cur] = sale - paid;
    });
    return acc;
  }, [salesByCurrency, paidByCurrency, currentPaidByCurrency]);

  const debtSuffix = useMemo(() => {
    if (!serviceIdsForContext.length || !contextReceiptsLoaded) return "";
    const parts = Object.entries(debtByCurrency)
      .filter(([, v]) => v > 0.01)
      .map(([cur, v]) => formatDebtLabel(v, cur));
    if (!Object.keys(debtByCurrency).length) return "";
    if (!parts.length) return "-NO ADEUDA SALDO-";
    return `-ADEUDA ${parts.join(" y ")}`;
  }, [
    serviceIdsForContext,
    contextReceiptsLoaded,
    debtByCurrency,
    formatDebtLabel,
  ]);

  const paymentDescriptionAuto = useMemo(() => {
    if (!paymentSummary.trim()) return "";
    const hasContextSelection =
      !!selectedContextId && serviceIdsForContext.length > 0;
    if (hasContextSelection && !contextReceiptsLoaded) return paymentSummary;
    const suffix = hasContextSelection ? debtSuffix.trim() : "";
    return suffix ? `${paymentSummary} ${suffix}` : paymentSummary;
  }, [
    paymentSummary,
    selectedContextId,
    serviceIdsForContext,
    contextReceiptsLoaded,
    debtSuffix,
  ]);

  useEffect(() => {
    if (editingReceiptId) return;
    setPaymentDescriptionState("");
    setPaymentDescriptionDirty(false);
  }, [selectedContextId, mode, editingReceiptId]);

  useEffect(() => {
    if (paymentDescriptionDirty) return;
    if (paymentDescriptionAuto.trim()) {
      setPaymentDescriptionState(paymentDescriptionAuto);
    } else if (!paymentSummary.trim()) {
      setPaymentDescriptionState("");
    }
  }, [paymentDescriptionAuto, paymentSummary, paymentDescriptionDirty]);

  /* ===== Pasajeros ===== */
  const [clientsCount, setClientsCount] = useState(
    Math.max(1, initialClientIds?.length || 1),
  );
  const [clientIds, setClientIds] = useState<(number | null)[]>(
    clientsCount === (initialClientIds?.length || 0)
      ? initialClientIds
      : Array.from({ length: Math.max(1, initialClientIds?.length || 1) }).map(
          (_, i) => initialClientIds?.[i] ?? null,
        ),
  );
  const normalizedLockedClientId = useMemo(() => {
    if (!lockClientSelection) return null;
    const raw = Number(initialClientIds?.[0] ?? 0);
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }, [initialClientIds, lockClientSelection]);

  useEffect(() => {
    if (!lockClientSelection || !normalizedLockedClientId) return;
    if (clientsCount !== 1) {
      setClientsCount(1);
    }
    const currentId = Number(clientIds[0] ?? 0);
    if (clientIds.length !== 1 || currentId !== normalizedLockedClientId) {
      setClientIds([normalizedLockedClientId]);
    }
  }, [clientIds, clientsCount, lockClientSelection, normalizedLockedClientId]);

  const onIncClient = () => {
    setClientsCount((c) => c + 1);
    setClientIds((arr) => [...arr, null]);
  };
  const onDecClient = () => {
    if (clientsCount <= 1) return;
    setClientsCount((c) => c - 1);
    setClientIds((arr) => arr.slice(0, -1));
  };
  const setClientAt = (index: number, client: Client | null) => {
    setClientIds((prev) => {
      const next = [...prev];
      next[index] = client ? client.id_client : null;
      return next;
    });
  };
  const excludeForIndex = (idx: number) =>
    clientIds.filter((_, i) => i !== idx).filter(Boolean) as number[];

  /* ===== Importe en palabras (PDF) ===== */
  const [amountWords, setAmountWords] = useState(initialAmountWords);

  useEffect(() => {
    if (!lockedCurrency) return;
    setBaseCurrency((prev) => prev || lockedCurrency);
  }, [lockedCurrency]);

  useEffect(() => {
    if (!conversionEnabled) return;
    setCounterCurrency((prev) => prev || effectiveCurrency);
  }, [conversionEnabled, effectiveCurrency]);

  /* ===== Attach search ===== */
  const attachSearchEnabled = attachEnabled && action === "attach";
  const { receiptQuery, setReceiptQuery, receiptOptions, loadingReceipts } =
    useGroupReceiptSearch({
      token,
      groupId,
      groupPassengerId,
      enabled: attachSearchEnabled,
      searchReceipts,
    });
  const [selectedReceiptId, setSelectedReceiptId] = useState<number | null>(
    null,
  );

  /* ===== Validación ===== */
  const [errors, setErrors] = useState<Record<string, string>>({});
  const notifyFirstValidationError = useCallback(
    (validationErrors: Record<string, string>) => {
      const firstMessage = Object.values(validationErrors).find(
        (message) => typeof message === "string" && message.trim().length > 0,
      );
      if (firstMessage) toast.error(firstMessage);
    },
    [],
  );

  const validateCreate = () => {
    const e: Record<string, string> = {};

    if (mode === "context") {
      if (!selectedContextId) e.context = "Elegi un contexto operativo.";
      if (requireServiceSelection && serviceIdsForContext.length === 0)
        e.services = "Selecciona al menos un servicio.";
    }

    if (!paymentLines.length) {
      e.payments = "Cargá al menos una línea de pago.";
    } else {
      paymentLines.forEach((l, idx) => {
        const isCredit =
          isCreditMethod(l.payment_method_id);

        const m = paymentMethodsUi.find(
          (pm) => pm.id_method === l.payment_method_id,
        );
        const requiresAcc = !!m?.requires_account;

        const amt = parseAmountInput(l.amount);
        if (!amt || amt <= 0) e[`payment_amount_${idx}`] = "Importe inválido.";
        if (!normalizeCurrencyCodeLoose(l.payment_currency))
          e[`payment_currency_${idx}`] = "Elegí moneda.";

        if (l.fee_mode !== "NONE") {
          const fv = parseAmountInput(l.fee_value);
          if (fv == null || fv < 0) {
            e[`payment_fee_value_${idx}`] = "Ajuste del cobro inválido.";
          }
          if (l.fee_mode === "PERCENT" && fv != null && fv > 1000) {
            e[`payment_fee_value_${idx}`] =
              "El porcentaje del ajuste es muy alto.";
          }
        }

        // 👇 clave: 0 es válido, solo invalidamos null/undefined
        if (l.payment_method_id == null)
          e[`payment_method_${idx}`] = "Elegí método.";

        if (isCredit && operatorCreditEnabled) {
          const lineCurrencyForError = normalizeCurrencyCodeLoose(
            l.payment_currency || effectiveCurrency,
          );
          if (!l.operator_id) e[`payment_operator_${idx}`] = "Elegí operador.";
          const accountsForOperator = creditAccountsForLine(l);
          if (!l.credit_account_id && accountsForOperator.length !== 1) {
            e[`payment_credit_account_${idx}`] =
              accountsForOperator.length === 0
                ? `El operador no tiene cuentas crédito en ${
                    lineCurrencyForError || "esta moneda"
                  }.`
                : "Elegí la cuenta crédito.";
          }
        }

        if (!isCredit && requiresAcc) {
          if (!l.account_id) e[`payment_account_${idx}`] = "Elegí cuenta.";
        }
      });
    }

    const total =
      paymentsTotalNum || (conversionEnabled ? 0 : suggestions?.base || 0);
    if (!total || total <= 0)
      e.amount = "El total es inválido. Cargá importes o usá el sugerido.";
    if (!effectiveCurrency)
      e.payments = "Elegí una moneda en las líneas de pago para continuar.";
    const issueDateOk = /^\d{4}-\d{2}-\d{2}$/.test(issueDate);
    if (!issueDateOk) e.issue_date = "Elegí la fecha del recibo.";
    const baseNum = parseAmountInput(baseAmount);
    if (conversionEnabled && baseAmount.trim() !== "") {
      if (!baseNum || baseNum <= 0) {
        e.base = "Ingresá un valor base válido.";
      } else if (!baseCurrency) {
        e.base = "Elegí la moneda del valor base.";
      } else if (lockedCurrency && baseCurrency !== lockedCurrency) {
        e.base = `La moneda base debe ser ${lockedCurrency}.`;
      }
    }

    if (
      mode === "context" &&
      hasMixedPaymentCurrencies &&
      (!baseNum || baseNum <= 0 || !baseCurrency)
    ) {
      e.base =
        "Con cobro en múltiples monedas tenés que completar conversión (valor base y moneda base).";
    }

    const counterNum = parseAmountInput(counterAmount);
    if (conversionEnabled && counterAmount.trim() !== "") {
      if (!counterNum || counterNum <= 0) {
        e.counter = "Ingresá un contravalor válido.";
      } else if (!counterCurrency) {
        e.counter = "Elegí la moneda del contravalor.";
      }
    }

    const overpaidCurrencies = Object.entries(debtByCurrency)
      .filter(([, value]) => value < -DEBT_TOLERANCE)
      .map(([currency]) => currency);
    if (overpaidCurrencies.length > 0) {
      e.amount = `El cobro excede el saldo pendiente en ${overpaidCurrencies.join(", ")}.`;
    }

    if (!amountWords.trim()) e.amountWords = "Ingresá el importe en palabras.";
    if (
      manualPdfItemsEnabled &&
      normalizedManualPdfItems.length === 0 &&
      !manualPdfFreeText.trim()
    ) {
      e.pdf_items =
        "Cargá al menos un ítem manual, un texto libre, o desactivá la carga manual del PDF.";
    }
    if (showServiceAllocationSection && serviceAdjustment.enabled) {
      if (!serviceAdjustment.lines.length)
        e.service_allocations =
          "Cargá al menos un monto por servicio o desactivá el ajuste.";
      else
        try {
          validateGroupReceiptServiceAllocations({
            raw: serviceAdjustment.lines,
            selectedServiceIds: serviceIdsForContext,
            services: selectedServices.map((service) => ({
              id: service.id_service,
              currency: service.currency,
              operatorId: null,
            })),
            receipt: allocationReceiptBudget,
            creditedByCurrency: currentPaidByCurrency,
          });
        } catch (error) {
          e.service_allocations =
            error instanceof Error
              ? error.message
              : "Revisá el ajuste por servicio.";
        }
    }
    setErrors(e);
    if (Object.keys(e).length > 0) {
      notifyFirstValidationError(e);
    }
    return Object.keys(e).length === 0;
  };

  const validateAttach = () => {
    const e: Record<string, string> = {};
    if (!selectedReceiptId) e.receipt = "Elegi un recibo.";
    if (!selectedContextId) e.context = "Elegi un contexto operativo.";
    if (requireServiceSelection && serviceIdsForContext.length === 0)
      e.services = "Selecciona al menos un servicio.";
    setErrors(e);
    if (Object.keys(e).length > 0) {
      notifyFirstValidationError(e);
    }
    return Object.keys(e).length === 0;
  };

  /* ===== Submit ===== */
  const [submitting, setSubmitting] = useState(false);

  const handleAttachExisting = async () => {
    if (!token || !selectedReceiptId || !selectedContextId) return;
    if (onAttachExisting) {
      await onAttachExisting({
        id_receipt: selectedReceiptId,
        contextId: selectedContextId,
        serviceIds: serviceIdsForContext,
      });
      return;
    }
    await attachExistingReceipt({
      token,
      receiptId: selectedReceiptId,
      bookingId: selectedContextId,
      serviceIds: serviceIdsForContext,
    });
  };

  const onLocalSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (action === "attach") {
      if (!validateAttach()) return;
      setSubmitting(true);
      try {
        await handleAttachExisting();
        toast.success("Recibo asociado correctamente.");
        setVisible(false);
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "No se pudo asociar el recibo.",
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!validateCreate()) return;

    // 👇 IMPORTANTE: no convertir null -> 0, porque 0 es nuestro crédito virtual
    const normalizedPayments: ReceiptPaymentLine[] = paymentLines
      .map((l): ReceiptPaymentLine => {
        const pmId =
          l.payment_method_id == null ? -1 : Number(l.payment_method_id);
        const isCredit = isCreditMethod(pmId);
        const feeValue = parseAmountInput(l.fee_value);
        const feeAmount = paymentLineFeeByKey[l.key] ?? calcPaymentLineFee(l);
        return {
          amount: parseAmountInput(l.amount) ?? 0,
          payment_method_id:
            l.payment_method_id == null ? null : Number(l.payment_method_id),
          account_id: isCredit ? null : (l.account_id ?? null),
          payment_currency: normalizeCurrencyCodeLoose(
            l.payment_currency || effectiveCurrency,
          ),
          fee_mode:
            l.fee_mode === "FIXED" || l.fee_mode === "PERCENT"
              ? l.fee_mode
              : undefined,
          fee_value:
            l.fee_mode === "FIXED" || l.fee_mode === "PERCENT"
              ? (feeValue ?? 0)
              : undefined,
          fee_amount: feeAmount > 0 ? feeAmount : undefined,
          fee_label:
            feeAmount > 0
              ? normalizeReceiptAdjustmentLabel(l.fee_label)
              : undefined,
          operator_id: l.operator_id ?? null,
          credit_account_id: l.credit_account_id ?? (isCredit && creditAccountsForLine(l).length === 1
            ? creditAccountsForLine(l)[0].id_credit_account
            : null),
        };
      })
      .filter((p) => {
        const pmId = Number(p.payment_method_id ?? NaN);
        const isCredit = isCreditMethod(pmId);
        return p.amount > 0 && (pmId > 0 || isCredit);
      });

    let finalAmount = normalizedPayments.reduce((acc, p) => acc + p.amount, 0);

    if (
      (!finalAmount || finalAmount <= 0) &&
      !conversionEnabled &&
      suggestions?.base != null
    ) {
      finalAmount = suggestions.base;
    }

    if (!finalAmount || finalAmount <= 0) {
      toast.error("El total del recibo es inválido.");
      return;
    }

    const finalFee = paymentsFeeTotalNum;
    const paymentFeeForPayload = finalFee > 0 ? finalFee : undefined;

    // para los campos legacy: preferí un pago real (>0), sino el primero (puede ser crédito)
    const primaryPayment =
      normalizedPayments.find(
        (p) => !isCreditMethod(p.payment_method_id),
      ) ??
      normalizedPayments[0] ??
      null;

    const single =
      normalizedPayments.length === 1 ? normalizedPayments[0] : null;

    const singleMethodName = single
      ? isCreditMethod(single.payment_method_id)
        ? CREDIT_METHOD
        : paymentMethodsUi.find((m) => m.id_method === single.payment_method_id)
            ?.name
      : undefined;

    const singleAccountName =
      single?.account_id != null
        ? accountsTyped.find((a) => a.id_account === single.account_id)
            ?.display_name ||
          accountsTyped.find((a) => a.id_account === single.account_id)?.name
        : undefined;

    const baseAmountNum = parseAmountInput(baseAmount);
    const counterAmountNum = parseAmountInput(counterAmount);
    const paymentCurrenciesForPayload = Array.from(
      new Set(
        normalizedPayments
          .map((p) => normalizeCurrencyCodeLoose(p.payment_currency || "ARS"))
          .filter(Boolean),
      ),
    );
    const hasMixedPayments = paymentCurrenciesForPayload.length > 1;
    const baseAmountValid = baseAmountNum != null && baseAmountNum > 0;
    const counterAmountValid = counterAmountNum != null && counterAmountNum > 0;
    const baseReady = conversionEnabled && baseAmountValid && !!baseCurrency;
    const useConversion = conversionEnabled && baseReady;
    const payloadAmount =
      hasMixedPayments && baseReady ? (baseAmountNum as number) : finalAmount;
    const payloadAmountCurrency =
      hasMixedPayments && baseReady
        ? baseCurrency || effectiveCurrency
        : effectiveCurrency;

    const payloadBaseAmount = baseReady ? baseAmountNum : undefined;
    const payloadBaseCurrency = baseReady
      ? baseCurrency || undefined
      : undefined;

    const payloadCounterAmount =
      conversionEnabled && counterAmountValid
        ? counterAmountNum
        : useConversion && !hasMixedPayments
          ? finalAmount
          : undefined;
    const payloadCounterCurrency =
      conversionEnabled && counterAmountValid
        ? counterCurrency || undefined
        : useConversion && !hasMixedPayments
          ? effectiveCurrency
          : undefined;
    const normalizedConcept = (concept ?? "").trim() || "Cobro de grupal";
    const normalizedPaymentDescription =
      paymentDescription?.trim() ||
      paymentDescriptionAuto.trim() ||
      paymentSummary.trim() ||
      undefined;
    const payloadClientIds = clientIds.filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v),
    );
    if (
      lockClientSelection &&
      normalizedLockedClientId &&
      !payloadClientIds.includes(normalizedLockedClientId)
    ) {
      payloadClientIds.splice(
        0,
        payloadClientIds.length,
        normalizedLockedClientId,
      );
    }

    const apiBody: ReceiptPayload = {
      ...(mode === "context" && selectedContextId
        ? {
            booking: { id_booking: selectedContextId },
            serviceIds: serviceIdsForContext,
          }
        : {}),

      ...(showServiceAllocationSection
        ? { serviceAllocations: serviceAdjustment.lines }
        : {}),
      issue_date: issueDate || undefined,
      concept: normalizedConcept,
      amount: payloadAmount,
      amountString: amountWords.trim(),
      amountCurrency: payloadAmountCurrency,

      payment_fee_amount: paymentFeeForPayload,

      clientIds: payloadClientIds,

      payment_method:
        singleMethodName ||
        (normalizedPayments.length > 1 ? "Múltiples" : undefined),
      account: singleAccountName,

      payment_method_id: primaryPayment?.payment_method_id ?? undefined,
      account_id: primaryPayment?.account_id ?? undefined,

      payments: normalizedPayments,
      pdf_items: {
        enabled: manualPdfItemsEnabled,
        items: normalizedManualPdfItems,
        freeText: manualPdfFreeText,
      },

      currency: normalizedPaymentDescription,

      base_amount: payloadBaseAmount,
      base_currency: payloadBaseCurrency,
      counter_amount: payloadCounterAmount,
      counter_currency: payloadCounterCurrency,
    };

    setSubmitting(true);
    try {
      await onSubmit(apiBody);
      toast.success(editingReceiptId ? "Recibo actualizado correctamente." : "Recibo creado correctamente.");
      setVisible(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "No se pudo crear el recibo.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  /* ===== UI helpers ===== */
  const formatNum = (n: number, cur = "ARS") =>
    new Intl.NumberFormat("es-AR", {
      style: "currency",
      currency: cur,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);

  return (
    <motion.div
      id="receipt-form"
      layout
      initial={{ maxHeight: 96, opacity: 1 }}
      animate={{
        maxHeight: visible ? 1600 : 96,
        opacity: 1,
        transition: { duration: 0.35, ease: "easeInOut" },
      }}
      className="mb-6 overflow-auto rounded-3xl border border-sky-300/80 bg-white text-slate-900 shadow-sm shadow-slate-900/10 backdrop-blur-md dark:border-sky-600/30 dark:bg-sky-950/10 dark:text-slate-100"
    >
      <GroupReceiptHeader
        visible={visible}
        onToggle={() => setVisible(!visible)}
        editingReceiptId={editingReceiptId}
        action={action}
        mode={mode}
        selectedContextDisplayId={selectedContextDisplayId}
        selectedServiceCount={serviceIdsForContext.length}
        effectiveCurrency={effectiveCurrency}
        lockedCurrency={lockedCurrency}
      />

      <AnimatePresence initial={false}>
        {visible && (
          <motion.div
            key="body"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <form
              onSubmit={onLocalSubmit}
              className="space-y-8 px-5 pb-8 pt-6 md:space-y-9 md:px-6"
            >
              <GroupContextSection
                attachEnabled={attachEnabled}
                action={action}
                setAction={setAction}
                hideContext={true}
                requireServiceSelection={requireServiceSelection}
                canToggleAgency={canToggleAgency}
                mode={mode}
                setMode={setMode}
                clearContextSelection={clearContextSelection}
                forcedContextMode={forcedContextMode}
                contextId={contextId}
                contextQuery={contextQuery}
                setContextQuery={setContextQuery}
                contextOptions={contextOptions}
                loadingContexts={loadingContexts}
                selectedContextId={selectedContextId}
                setSelectedContextId={setSelectedContextId}
                services={services}
                loadingServices={loadingServices}
                selectedServiceIds={selectedServiceIds}
                effectiveServiceIds={serviceIdsForContext}
                toggleService={toggleService}
                serviceDisabledReasons={serviceDisabledReasons}
                lockedCurrency={lockedCurrency}
                effectiveCurrency={effectiveCurrency}
                errors={errors}
                formatNum={formatNum}
              />

              <GroupAttachReceiptSection
                show={attachEnabled && action === "attach"}
                receiptQuery={receiptQuery}
                setReceiptQuery={setReceiptQuery}
                receiptOptions={receiptOptions}
                loadingReceipts={loadingReceipts}
                selectedReceiptId={selectedReceiptId}
                setSelectedReceiptId={setSelectedReceiptId}
                errors={errors}
              />

              {action === "create" && (
                <GroupCreateReceiptFields
                  token={token}
                  isCreditMethod={isCreditMethod}
                  issueDate={issueDate}
                  setIssueDate={setIssueDate}
                  clientsCount={clientsCount}
                  clientIds={clientIds}
                  lockClientSelection={lockClientSelection}
                  lockedClientLabel={lockedClientLabel}
                  onIncClient={onIncClient}
                  onDecClient={onDecClient}
                  setClientAt={setClientAt}
                  excludeForIndex={excludeForIndex}
                  amountReceived={amountReceived}
                  feeAmount={feeAmount}
                  clientTotal={clientTotal}
                  lockedCurrency={lockedCurrency}
                  loadingPicks={loadingPicks}
                  currencies={currenciesTyped}
                  effectiveCurrency={effectiveCurrency}
                  currencyOverride={currencyOverride}
                  conversionEnabled={conversionEnabled}
                  setConversionEnabled={setConversionEnabled}
                  suggestions={suggestions}
                  applySuggestedAmounts={applySuggestedAmounts}
                  formatNum={formatNum}
                  amountWords={amountWords}
                  setAmountWords={setAmountWords}
                  paymentMethods={paymentMethodsUi}
                  accounts={accountsTyped}
                  getFilteredAccountsByCurrency={getFilteredAccountsByCurrency}
                  hasMixedPaymentCurrencies={hasMixedPaymentCurrencies}
                  paymentLines={paymentLines}
                  addPaymentLine={addPaymentLine}
                  removePaymentLine={removePaymentLine}
                  setPaymentLineAmount={setPaymentLineAmount}
                  setPaymentLineMethod={setPaymentLineMethod}
                  setPaymentLineAccount={setPaymentLineAccount}
                  setPaymentLineCurrency={setPaymentLineCurrency}
                  setPaymentLineFeeMode={setPaymentLineFeeMode}
                  setPaymentLineFeeValue={setPaymentLineFeeValue}
                  setPaymentLineFeeLabel={setPaymentLineFeeLabel}
                  getPaymentLineFee={(key) => paymentLineFeeByKey[key] ?? 0}
                  getPaymentLineImpact={(key) =>
                    paymentLineImpactByKey[key] ?? 0
                  }
                  setPaymentLineOperator={setPaymentLineOperator}
                  setPaymentLineCreditAccount={setPaymentLineCreditAccount}
                  operators={operators}
                  creditAccountsByOperator={creditAccountsByOperator}
                  loadingCreditAccountsByOperator={
                    loadingCreditAccountsByOperator
                  }
                  paymentDescription={paymentDescription}
                  setPaymentDescription={handlePaymentDescriptionChange}
                  manualPdfItemsEnabled={manualPdfItemsEnabled}
                  setManualPdfItemsEnabled={setManualPdfItemsEnabled}
                  manualPdfItems={manualPdfItems}
                  manualPdfFreeText={manualPdfFreeText}
                  addManualPdfItem={addManualPdfItem}
                  removeManualPdfItem={removeManualPdfItem}
                  setManualPdfItemDescription={setManualPdfItemDescription}
                  setManualPdfItemDateLabel={setManualPdfItemDateLabel}
                  setManualPdfFreeText={setManualPdfFreeText}
                  concept={concept}
                  setConcept={setConcept}
                  baseAmount={baseAmount}
                  setBaseAmount={setBaseAmount}
                  baseCurrency={baseCurrency}
                  setBaseCurrency={setBaseCurrency}
                  counterAmount={counterAmount}
                  setCounterAmount={setCounterAmount}
                  counterCurrency={counterCurrency}
                  setCounterCurrency={setCounterCurrency}
                  serviceAllocationSection={
                    <ReceiptServiceAllocationSection
                      {...serviceAdjustment.section}
                      showServiceAllocationSection={
                        showServiceAllocationSection
                      }
                      allocationPaymentCurrencyOptions={Object.keys(
                        paymentAvailableForAllocationByCurrency,
                      )}
                      paymentAvailableForAllocationByCurrency={
                        paymentAvailableForAllocationByCurrency
                      }
                      currencies={currenciesTyped}
                      effectiveCurrency={effectiveCurrency}
                      formatNum={formatNum}
                      errors={errors}
                    />
                  }
                  errors={errors}
                />
              )}

              {/* ACTION BAR */}
              <div className="sticky bottom-0 z-10 -mx-5 flex flex-wrap justify-end gap-3 border-t border-sky-300/70 bg-white px-5 py-4 backdrop-blur-sm dark:border-sky-600/30 dark:bg-sky-950/10 md:-mx-6 md:px-6">
                {onCancel && (
                  <button
                    type="button"
                    onClick={onCancel}
                    className="rounded-full border border-slate-300/80 bg-white/85 px-6 py-2 text-[13px] text-slate-700 shadow-sm shadow-slate-900/10 transition active:scale-[0.98] disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900/70 dark:text-slate-200 md:text-sm"
                  >
                    Cancelar
                  </button>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting}
                  className={`rounded-full border px-6 py-2 text-[13px] font-semibold transition active:scale-[0.98] md:text-sm ${
                    submitting
                      ? "cursor-not-allowed border-slate-300/60 bg-slate-200 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                      : "border-sky-300/80 bg-sky-100/80 text-sky-900 shadow-sm shadow-sky-100/60 hover:bg-sky-100 dark:border-sky-700 dark:bg-sky-900/25 dark:text-sky-100 dark:hover:bg-sky-900/35"
                  }`}
                >
                  {submitting ? (
                    <Spinner />
                  ) : editingReceiptId ? (
                    "Guardar Cambios"
                  ) : action === "attach" ? (
                    "Asociar Recibo"
                  ) : (
                    "Crear Recibo"
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
