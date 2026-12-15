// src/components/receipts/ReceiptForm.tsx
"use client";

import {
  accountsForQuery,
  creditAccountQuery,
  type CreditAccountOption,
  VIRTUAL_OPERATOR_CREDIT_METHOD_ID,
  VIRTUAL_CLIENT_CREDIT_METHOD_ID,
  normalizeMethodName,
  isOperatorCreditMethodName,
  isClientCreditMethodName,
} from "@/utils/receipts/creditMethods";
import { buildServiceAllocationAvailabilityByCurrency } from "@/utils/receipts/serviceAllocationBudget";
import {
  isBookingSalePending,
  reconcileCustomer,
  splitWithinBalances,
} from "@/utils/receipts/serviceScope";
import {
  appliedAfterEdit,
  clientDeposits,
  newExcess,
  receiptCustomerAmounts,
} from "@/utils/receipts/paidByCurrency";
import React, {
  FormEvent,
  useEffect,
  useMemo,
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
  BookingOption,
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

import { asArray, parseAmountInput } from "@/utils/receipts/receiptForm";
import { filterAccountsByCurrency } from "@/utils/receipts/accounts";
import {
  decodeReceiptPdfItemsPayload,
  encodeReceiptPdfItemsPayload,
  normalizeReceiptPdfManualItems,
} from "@/utils/receipts/pdfItemsPayload";
import {
  DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
  normalizeReceiptAdjustmentLabel,
} from "@/utils/receipts/paymentAdjustments";
import {
  type ReceiptServiceSelectionMode,
  normalizeReceiptServiceSelectionMode,
} from "@/utils/receiptServiceSelection";

import { useFinancePicks } from "@/hooks/receipts/useFinancePicks";
import { useBookingSearch } from "@/hooks/receipts/useBookingSearch";
import { useServicesForBooking } from "@/hooks/receipts/useServicesForBooking";
import { useReceiptSearch } from "@/hooks/receipts/useReceiptSearch";

import { attachExistingReceipt } from "@/services/receipts/attach";

import ReceiptHeader from "@/components/receipts/receipt-form/ReceiptHeader";
import ContextSection from "@/components/receipts/receipt-form/ContextSection";
import AttachReceiptSection from "@/components/receipts/receipt-form/AttachReceiptSection";
import CreateReceiptFields from "@/components/receipts/receipt-form/CreateReceiptFields";

type Mode = "agency" | "booking";

const OPERATOR_CREDIT_METHOD_LABEL = "Crédito/corriente operador";
const CLIENT_CREDIT_METHOD_LABEL = "Crédito/corriente cliente";

const hasAutoDebtSuffix = (value: string) =>
  /\s-(?:ADEUDA\b|NO ADEUDA SALDO-?)/i.test(String(value || ""));

// 👇 Cambiá esto si tu endpoint es otro
const CREDIT_ACCOUNTS_ENDPOINT = "/api/credit/account";

type OperatorLite = {
  id_operator: number;
  name: string;
};

type PaymentDraft = {
  key: string;
  amount: string;
  payment_method_id: number | null;
  account_id: number | null;
  payment_method_text?: string | null;
  account_text?: string | null;
  payment_currency: string;
  fee_mode: "NONE" | ReceiptPaymentFeeMode;
  fee_value: string;
  fee_label: string;

  // crédito operador
  operator_id: number | null;
  client_id: number | null;
  client_credit_mode: "DEBIT" | "CREDIT";

  // ✅ cuenta crédito (CreditAccount)
  credit_account_id: number | null;
};

type ReceiptForDebt = {
  id_receipt?: number;
  credit_excess_by_currency?: Record<string, number>;
  credit_added_by_currency?: Record<string, number>;
  amount?: number | string | null;
  amount_currency?: string | null;
  base_amount?: number | string | null;
  base_currency?: string | null;
  payment_fee_amount?: number | string | null;
  payment_fee_currency?: string | null;
  serviceIds?: number[] | null;
  service_allocations?: Array<{
    service_id?: number | string | null;
    amount_service?: number | string | null;
    service_currency?: string | null;
    amount_payment?: number | string | null;
    payment_currency?: string | null;
    fx_rate?: number | string | null;
  }> | null;
  payments?: Array<{
    amount?: number | string | null;
    payment_currency?: string | null;
    fee_amount?: number | string | null;
  }> | null;
};

type InitialReceiptServiceAllocation = {
  service_id: number;
  amount_service: number | string;
  service_currency?: string | null;
  amount_payment?: number | string | null;
  payment_currency?: string | null;
  fx_rate?: number | string | null;
};

type ServiceAllocationPresetMode = "manual" | "split_payment" | "use_costs";
type ManualPdfItemDraft = {
  key: string;
  description: string;
  date_label: string;
};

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
const DEBT_TOLERANCE = 0.01;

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
const normalizeOptionalCurrencyCodeLoose = (
  raw: string | null | undefined,
): string => {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  return normalizeCurrencyCodeLoose(trimmed);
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

const normalizeIdListLoose = (input: unknown): number[] => {
  if (!Array.isArray(input)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const raw of input) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) continue;
    const id = Math.trunc(n);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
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
    return round2(Math.max(0, amount) * (rawFeeValue / 100));
  }
  return round2(rawFeeValue);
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

const formatCurrencyBreakdown = (totals: Record<string, number>) => {
  const parts = Object.entries(totals)
    .filter(([, value]) => Math.abs(value) > 0.000001)
    .map(([currency, value]) =>
      formatCurrencyMoney(round2(value), normalizeCurrencyCodeLoose(currency)),
    );
  return parts.length ? parts.join(" + ") : "";
};

const normalizeSaleTotalsLoose = (input: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  const obj = input as Record<string, unknown>;
  for (const [keyRaw, val] of Object.entries(obj)) {
    const key = normalizeCurrencyCodeLoose(keyRaw);
    const n =
      typeof val === "number"
        ? val
        : Number(String(val ?? "").replace(",", "."));
    if (Number.isFinite(n) && n >= 0) out[key] = n;
  }
  return out;
};

export interface ReceiptFormProps {
  token: string | null;

  editingReceiptId?: number | null;
  isFormVisible?: boolean;
  setIsFormVisible?: React.Dispatch<React.SetStateAction<boolean>>;

  bookingId?: number;
  bookingDisplayId?: number;
  allowAgency?: boolean;

  searchBookings?: (q: string) => Promise<BookingOption[]>;
  loadServicesForBooking?: (bookingId: number) => Promise<ServiceLite[]>;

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
  initialPayments?: ReceiptPaymentLine[];
  initialServiceAllocations?: InitialReceiptServiceAllocation[];

  onSubmit: (payload: ReceiptPayload) => Promise<SubmitResult> | SubmitResult;
  onCancel?: () => void;

  enableAttachAction?: boolean;
  searchReceipts?: (q: string) => Promise<AttachableReceiptOption[]>;
  onAttachExisting?: (args: {
    id_receipt: number;
    bookingId: number;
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

export default function ReceiptForm({
  token,
  editingReceiptId = null,
  isFormVisible,
  setIsFormVisible,
  bookingId,
  bookingDisplayId,
  allowAgency = true,
  searchBookings,
  loadServicesForBooking,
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
  initialPayments = [],
  initialServiceAllocations = [],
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

  /* ===== Crédito/corriente: métodos reales o virtuales ===== */
  const paymentMethodsUi = useMemo(() => {
    const hasOperatorCreditInDb = paymentMethodsTyped.some((pm) =>
      isOperatorCreditMethodName(pm.name || ""),
    );
    const hasClientCreditInDb = paymentMethodsTyped.some((pm) =>
      isClientCreditMethodName(pm.name || ""),
    );

    if (hasOperatorCreditInDb && hasClientCreditInDb)
      return paymentMethodsTyped;

    const virtualMethods: FinancePaymentMethod[] = [];
    if (!hasOperatorCreditInDb) {
      virtualMethods.push({
        id_method: VIRTUAL_OPERATOR_CREDIT_METHOD_ID,
        name: OPERATOR_CREDIT_METHOD_LABEL,
        requires_account: false,
        enabled: true,
      });
    }
    if (!hasClientCreditInDb) {
      virtualMethods.push({
        id_method: VIRTUAL_CLIENT_CREDIT_METHOD_ID,
        name: CLIENT_CREDIT_METHOD_LABEL,
        requires_account: false,
        enabled: true,
      });
    }

    return [...virtualMethods, ...paymentMethodsTyped];
  }, [paymentMethodsTyped]);

  const isOperatorCreditPayment = useCallback(
    (methodId: number | null | undefined) =>
      methodId === VIRTUAL_OPERATOR_CREDIT_METHOD_ID ||
      paymentMethodsTyped.some(
        (m) =>
          m.id_method === methodId && isOperatorCreditMethodName(m.name || ""),
      ),
    [paymentMethodsTyped],
  );
  const isClientCreditPayment = useCallback(
    (methodId: number | null | undefined) =>
      methodId === VIRTUAL_CLIENT_CREDIT_METHOD_ID ||
      paymentMethodsTyped.some(
        (m) =>
          m.id_method === methodId && isClientCreditMethodName(m.name || ""),
      ),
    [paymentMethodsTyped],
  );

  const isAnyCreditPayment = useCallback(
    (methodId: number | null | undefined) =>
      isOperatorCreditPayment(methodId) || isClientCreditPayment(methodId),
    [isOperatorCreditPayment, isClientCreditPayment],
  );

  /* ===== Mode ===== */
  const forcedBookingMode = !!bookingId;
  const [mode, setMode] = useState<Mode>(
    forcedBookingMode ? "booking" : "agency",
  );

  useEffect(() => {
    if (forcedBookingMode) setMode("booking");
  }, [forcedBookingMode]);

  useEffect(() => {
    if (action === "attach") setMode("booking");
  }, [action]);

  const canToggleAgency =
    !forcedBookingMode && allowAgency && action !== "attach";

  /* ===== Booking ===== */
  const [selectedBookingId, setSelectedBookingId] = useState<number | null>(
    bookingId ?? null,
  );

  useEffect(() => {
    const nextBookingId =
      typeof bookingId === "number" &&
      Number.isFinite(bookingId) &&
      bookingId > 0
        ? bookingId
        : null;
    if (nextBookingId == null) return;
    setSelectedBookingId((prev) =>
      prev === nextBookingId ? prev : nextBookingId,
    );
  }, [bookingId]);

  const bookingSearchEnabled = !forcedBookingMode && mode === "booking";
  const { bookingQuery, setBookingQuery, bookingOptions, loadingBookings } =
    useBookingSearch({
      token,
      enabled: bookingSearchEnabled,
      searchBookings,
    });

  /* ===== Services ===== */
  const { services, loadingServices } = useServicesForBooking({
    bookingId: selectedBookingId,
    loadServicesForBooking,
  });

  const normalizedInitialServiceAllocations = useMemo(() => {
    const rows = Array.isArray(initialServiceAllocations)
      ? initialServiceAllocations
      : [];
    return rows
      .map((alloc) => {
        const serviceId = Number(alloc?.service_id);
        if (!Number.isFinite(serviceId) || serviceId <= 0) return null;

        const amountService = toNumberLoose(alloc?.amount_service ?? 0);
        if (!Number.isFinite(amountService) || amountService <= 0) return null;

        const serviceCurrency = normalizeCurrencyCodeLoose(
          alloc?.service_currency || "ARS",
        );
        const parsedPaymentCurrency = normalizeOptionalCurrencyCodeLoose(
          alloc?.payment_currency || "",
        );
        const paymentCurrency = parsedPaymentCurrency || serviceCurrency;
        const rawAmountPayment = toNumberLoose(alloc?.amount_payment ?? 0);
        const amountPayment =
          rawAmountPayment > 0
            ? rawAmountPayment
            : paymentCurrency === serviceCurrency
              ? amountService
              : 0;
        const rawFxRate = toNumberLoose(alloc?.fx_rate ?? 0);
        const fxRate =
          rawFxRate > 0
            ? rawFxRate
            : amountPayment > 0 && paymentCurrency !== serviceCurrency
              ? amountPayment / amountService
              : 0;

        return {
          service_id: Math.trunc(serviceId),
          amount_service: round2(amountService),
          service_currency: serviceCurrency,
          ...(paymentCurrency ? { payment_currency: paymentCurrency } : {}),
          ...(amountPayment > 0
            ? { amount_payment: round2(amountPayment) }
            : {}),
          ...(fxRate > 0 ? { fx_rate: Number(fxRate.toFixed(6)) } : {}),
        };
      })
      .filter(
        (
          alloc,
        ): alloc is {
          service_id: number;
          amount_service: number;
          service_currency: string;
          amount_payment?: number;
          payment_currency?: string;
          fx_rate?: number;
        } => alloc !== null,
      );
  }, [initialServiceAllocations]);

  const normalizedInitialServiceIds = useMemo(() => {
    const fromIds = normalizeIdListLoose(initialServiceIds);
    if (fromIds.length > 0) return fromIds;
    return normalizedInitialServiceAllocations.map((alloc) => alloc.service_id);
  }, [initialServiceIds, normalizedInitialServiceAllocations]);

  const [selectedServiceIds, setSelectedServiceIds] = useState<number[]>(
    normalizedInitialServiceIds,
  );
  const [receiptServiceSelectionMode, setReceiptServiceSelectionMode] =
    useState<ReceiptServiceSelectionMode>("required");

  useEffect(() => {
    setSelectedServiceIds((prev) =>
      prev.filter((id) => services.some((s) => s.id_service === id)),
    );
  }, [services]);

  useEffect(() => {
    if (!editingReceiptId) return;
    setSelectedServiceIds(normalizedInitialServiceIds);
  }, [editingReceiptId, normalizedInitialServiceIds]);

  const allBookingServiceIds = useMemo(
    () => services.map((s) => s.id_service),
    [services],
  );
  const serviceIdsForContext = useMemo(() => {
    if (mode !== "booking" || !selectedBookingId) return selectedServiceIds;
    if (receiptServiceSelectionMode === "booking") return allBookingServiceIds;
    if (selectedServiceIds.length > 0) return selectedServiceIds;
    if (receiptServiceSelectionMode === "optional") return allBookingServiceIds;
    return selectedServiceIds;
  }, [
    mode,
    selectedBookingId,
    receiptServiceSelectionMode,
    selectedServiceIds,
    allBookingServiceIds,
  ]);
  const hideContextSection =
    receiptServiceSelectionMode === "booking" &&
    forcedBookingMode &&
    mode === "booking" &&
    action !== "create";

  const userSelectedServices = useMemo(
    () => services.filter((s) => selectedServiceIds.includes(s.id_service)),
    [services, selectedServiceIds],
  );

  const selectedServices = useMemo(
    () => services.filter((s) => serviceIdsForContext.includes(s.id_service)),
    [services, serviceIdsForContext],
  );
  const allocationServices = useMemo(() => {
    if (mode !== "booking") return [] as ServiceLite[];
    if (receiptServiceSelectionMode === "booking") return selectedServices;
    return userSelectedServices;
  }, [
    mode,
    receiptServiceSelectionMode,
    selectedServices,
    userSelectedServices,
  ]);
  const [manualServiceAllocationsEnabled, setManualServiceAllocationsEnabled] =
    useState(normalizedInitialServiceAllocations.length > 0);
  const [serviceAllocationAmountsById, setServiceAllocationAmountsById] =
    useState<Record<number, string>>(() => {
      const out: Record<number, string> = {};
      for (const alloc of normalizedInitialServiceAllocations) {
        const serviceId = Number(alloc?.service_id);
        const amountRaw = Number(alloc?.amount_service ?? 0);
        if (!Number.isFinite(serviceId) || serviceId <= 0) continue;
        if (!Number.isFinite(amountRaw) || amountRaw <= 0) continue;
        out[Math.trunc(serviceId)] = String(amountRaw);
      }
      return out;
    });
  const [
    serviceAllocationPaymentAmountsById,
    setServiceAllocationPaymentAmountsById,
  ] = useState<Record<number, string>>(() => {
    const out: Record<number, string> = {};
    for (const alloc of normalizedInitialServiceAllocations) {
      const serviceId = Number(alloc?.service_id);
      const amountRaw = Number(alloc?.amount_payment ?? 0);
      if (!Number.isFinite(serviceId) || serviceId <= 0) continue;
      if (!Number.isFinite(amountRaw) || amountRaw <= 0) continue;
      out[Math.trunc(serviceId)] = String(amountRaw);
    }
    return out;
  });
  const [
    serviceAllocationPaymentCurrencyById,
    setServiceAllocationPaymentCurrencyById,
  ] = useState<Record<number, string>>(() => {
    const out: Record<number, string> = {};
    for (const alloc of normalizedInitialServiceAllocations) {
      const serviceId = Number(alloc?.service_id);
      const paymentCurrency = normalizeOptionalCurrencyCodeLoose(
        alloc?.payment_currency || "",
      );
      if (!Number.isFinite(serviceId) || serviceId <= 0) continue;
      if (!paymentCurrency) continue;
      out[Math.trunc(serviceId)] = paymentCurrency;
    }
    return out;
  });

  useEffect(() => {
    if (!editingReceiptId) return;
    setManualServiceAllocationsEnabled(
      normalizedInitialServiceAllocations.length > 0,
    );
    setServiceAllocationPresetMode("manual");
    setServiceAllocationAmountsById(() => {
      const out: Record<number, string> = {};
      for (const alloc of normalizedInitialServiceAllocations) {
        out[alloc.service_id] = String(alloc.amount_service);
      }
      return out;
    });
    setServiceAllocationPaymentAmountsById(() => {
      const out: Record<number, string> = {};
      for (const alloc of normalizedInitialServiceAllocations) {
        const amountPayment = toNumberLoose(alloc.amount_payment ?? 0);
        if (amountPayment > 0) out[alloc.service_id] = String(amountPayment);
      }
      return out;
    });
    setServiceAllocationPaymentCurrencyById(() => {
      const out: Record<number, string> = {};
      for (const alloc of normalizedInitialServiceAllocations) {
        const paymentCurrency = normalizeOptionalCurrencyCodeLoose(
          alloc.payment_currency || "",
        );
        if (paymentCurrency) out[alloc.service_id] = paymentCurrency;
      }
      return out;
    });
  }, [editingReceiptId, normalizedInitialServiceAllocations]);

  useEffect(() => {
    setServiceAllocationAmountsById((prev) => {
      const validIds = new Set(
        services
          .map((service) => Number(service.id_service))
          .filter((id) => Number.isFinite(id) && id > 0),
      );
      const next: Record<number, string> = {};
      for (const [key, value] of Object.entries(prev)) {
        const id = Number(key);
        if (!Number.isFinite(id) || !validIds.has(id)) continue;
        next[id] = value;
      }
      return next;
    });
  }, [services]);
  useEffect(() => {
    setServiceAllocationPaymentAmountsById((prev) => {
      const validIds = new Set(
        services
          .map((service) => Number(service.id_service))
          .filter((id) => Number.isFinite(id) && id > 0),
      );
      const next: Record<number, string> = {};
      for (const [key, value] of Object.entries(prev)) {
        const id = Number(key);
        if (!Number.isFinite(id) || !validIds.has(id)) continue;
        next[id] = value;
      }
      return next;
    });
  }, [services]);
  useEffect(() => {
    setServiceAllocationPaymentCurrencyById((prev) => {
      const validIds = new Set(
        services
          .map((service) => Number(service.id_service))
          .filter((id) => Number.isFinite(id) && id > 0),
      );
      const next: Record<number, string> = {};
      for (const [key, value] of Object.entries(prev)) {
        const id = Number(key);
        if (!Number.isFinite(id) || !validIds.has(id)) continue;
        const currency = normalizeOptionalCurrencyCodeLoose(value || "");
        if (!currency) continue;
        next[id] = currency;
      }
      return next;
    });
  }, [services]);

  const setServiceAllocationAmount = useCallback(
    (serviceId: number, value: string) => {
      if (!Number.isFinite(serviceId) || serviceId <= 0) return;
      setServiceAllocationAmountsById((prev) => ({
        ...prev,
        [Math.trunc(serviceId)]: value,
      }));
    },
    [],
  );
  const setServiceAllocationPaymentAmount = useCallback(
    (serviceId: number, value: string) => {
      if (!Number.isFinite(serviceId) || serviceId <= 0) return;
      setServiceAllocationPaymentAmountsById((prev) => ({
        ...prev,
        [Math.trunc(serviceId)]: value,
      }));
    },
    [],
  );
  const setServiceAllocationPaymentCurrency = useCallback(
    (serviceId: number, currencyCode: string) => {
      if (!Number.isFinite(serviceId) || serviceId <= 0) return;
      const normalized = normalizeOptionalCurrencyCodeLoose(currencyCode || "");
      if (!normalized) return;
      setServiceAllocationPaymentCurrencyById((prev) => ({
        ...prev,
        [Math.trunc(serviceId)]: normalized,
      }));
    },
    [],
  );
  const [serviceAllocationPresetMode, setServiceAllocationPresetMode] =
    useState<ServiceAllocationPresetMode>("manual");
  const selectedServiceCurrencies = useMemo(
    () =>
      Array.from(
        new Set(
          allocationServices.map((service) =>
            normalizeCurrencyCodeLoose(service.currency || "ARS"),
          ),
        ),
      ),
    [allocationServices],
  );

  useEffect(() => {
    if (manualServiceAllocationsEnabled && allocationServices.length === 0) {
      setManualServiceAllocationsEnabled(false);
    }
  }, [manualServiceAllocationsEnabled, allocationServices]);

  const selectedBookingDisplayId = useMemo(() => {
    if (!selectedBookingId) return null;
    const opt = bookingOptions.find((b) => b.id_booking === selectedBookingId);
    if (
      typeof opt?.agency_booking_id === "number" &&
      opt.agency_booking_id > 0
    ) {
      return opt.agency_booking_id;
    }
    if (
      selectedBookingId === bookingId &&
      typeof bookingDisplayId === "number" &&
      Number.isFinite(bookingDisplayId) &&
      bookingDisplayId > 0
    ) {
      return Math.trunc(bookingDisplayId);
    }
    return selectedBookingId;
  }, [bookingDisplayId, bookingId, bookingOptions, selectedBookingId]);

  const [bookingReceipts, setBookingReceipts] = useState<ReceiptForDebt[]>([]);
  const [bookingReceiptsLoaded, setBookingReceiptsLoaded] = useState(false);
  const [bookingSaleTotals, setBookingSaleTotals] = useState<
    Record<string, number>
  >({});
  const [bookingSaleOverride, setBookingSaleOverride] = useState<
    boolean | null
  >(null);
  const [bookingContextLoaded, setBookingContextLoaded] = useState(false);
  const [inheritedUseBookingSaleTotal, setInheritedUseBookingSaleTotal] =
    useState(false);
  const [billingBreakdownMode, setBillingBreakdownMode] = useState<
    "auto" | "manual"
  >("auto");
  const [calcConfigLoaded, setCalcConfigLoaded] = useState(false);

  const bookingSaleMode =
    mode === "booking"
      ? typeof bookingSaleOverride === "boolean"
        ? bookingSaleOverride
        : inheritedUseBookingSaleTotal
      : false;
  const relevantReceipts = useMemo(() => {
    if (!bookingReceipts.length) return [];
    const receiptsExcludingCurrent =
      editingReceiptId &&
      Number.isFinite(editingReceiptId) &&
      editingReceiptId > 0
        ? bookingReceipts.filter((r) => {
            const receiptId = Number(
              (r as { id_receipt?: unknown; id?: unknown }).id_receipt ??
                (r as { id?: unknown }).id,
            );
            return !(
              Number.isFinite(receiptId) &&
              Math.trunc(receiptId) === Math.trunc(editingReceiptId)
            );
          })
        : bookingReceipts;
    return receiptsExcludingCurrent;
  }, [bookingReceipts, editingReceiptId]);

  const {
    remaining,
    rows: balanceRows,
    hasPendingOutsideSelection,
  } = useMemo(
    () =>
      reconcileCustomer({
        services,
        receipts: relevantReceipts,
        bookingSaleMode,
        bookingSaleTotals,
        manual: billingBreakdownMode === "manual",
        selectedServiceIds: serviceIdsForContext,
      }),
    [
      services,
      relevantReceipts,
      bookingSaleMode,
      bookingSaleTotals,
      billingBreakdownMode,
      serviceIdsForContext,
    ],
  );

  const lockedCurrency = useMemo(() => {
    if (bookingSaleMode || !userSelectedServices.length) return null;
    const first = userSelectedServices[0].currency;
    return userSelectedServices.every((service) => service.currency === first)
      ? first
      : null;
  }, [userSelectedServices, bookingSaleMode]);

  const toggleService = (svc: ServiceLite) => {
    setSelectedServiceIds((prev) =>
      prev.includes(svc.id_service)
        ? prev.filter((id) => id !== svc.id_service)
        : [...prev, svc.id_service],
    );
  };

  const clearBookingContext = () => {
    setSelectedBookingId(null);
    setSelectedServiceIds([]);
  };

  useEffect(() => {
    if (editingReceiptId) return;
    setManualServiceAllocationsEnabled(false);
    setServiceAllocationAmountsById({});
    setServiceAllocationPaymentAmountsById({});
    setServiceAllocationPaymentCurrencyById({});
    setServiceAllocationPresetMode("manual");
  }, [selectedBookingId, mode, action, editingReceiptId]);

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
    if (bookingSaleMode) {
      const candidates = Object.entries(remaining).filter(
        ([, amount]) => amount > 0,
      );
      if (
        !bookingReceiptsLoaded ||
        !bookingContextLoaded ||
        !calcConfigLoaded ||
        candidates.length !== 1 ||
        candidates[0][0] !== defaultCurrency
      )
        return null;
      const base = candidates[0][1];
      return { base, fee: null, total: base };
    }
    if (!selectedServices.length) return null;
    const currenciesInSelection = new Set(
      selectedServices.map((s) =>
        normalizeCurrencyCodeLoose(s.currency || "ARS"),
      ),
    );
    if (currenciesInSelection.size > 1) return null;

    const base = selectedServices.reduce((acc, service) => {
      if (
        typeof service.pending_amount === "number" &&
        Number.isFinite(service.pending_amount)
      ) {
        return acc + Math.max(0, service.pending_amount);
      }
      return acc + (service.sale_price ?? 0);
    }, 0);
    const fee = selectedServices.reduce((acc, service) => {
      if (
        typeof service.pending_amount === "number" &&
        Number.isFinite(service.pending_amount)
      ) {
        return acc;
      }
      return acc + (service.card_interest ?? 0);
    }, 0);
    const currency = Array.from(currenciesInSelection)[0];
    const total = base + fee;
    if (base <= 0 && fee <= 0) return null;
    if (
      bookingReceiptsLoaded &&
      bookingContextLoaded &&
      calcConfigLoaded &&
      total > (remaining[currency] ?? 0)
    ) {
      const available = remaining[currency] ?? 0;
      return available > 0
        ? { base: available, total: available, fee: null }
        : null;
    }
    return {
      base: base > 0 ? base : null,
      fee: fee > 0 ? fee : null,
      total: total > 0 ? total : null,
    };
  }, [
    selectedServices,
    bookingSaleMode,
    remaining,
    bookingReceiptsLoaded,
    bookingContextLoaded,
    calcConfigLoaded,
    defaultCurrency,
  ]);

  const normalizedServiceAllocationsForPayload = useMemo(() => {
    if (!manualServiceAllocationsEnabled)
      return [] as ReceiptServiceAllocationLine[];
    if (!allocationServices.length) return [] as ReceiptServiceAllocationLine[];

    const serviceById = new Map(
      services.map((service) => [service.id_service, service]),
    );
    const out: ReceiptServiceAllocationLine[] = [];

    for (const service of allocationServices) {
      const serviceId = service.id_service;
      const amount = parseAmountInput(
        serviceAllocationAmountsById[serviceId] || "",
      );
      if (amount == null || amount <= 0) continue;
      const resolvedService = serviceById.get(serviceId);
      const serviceCurrency = normalizeCurrencyCodeLoose(
        resolvedService?.currency || "ARS",
      );
      const paymentCurrency = normalizeCurrencyCodeLoose(
        serviceAllocationPaymentCurrencyById[serviceId] || serviceCurrency,
      );
      const amountPayment = parseAmountInput(
        serviceAllocationPaymentAmountsById[serviceId] || "",
      );
      const isCrossCurrency = paymentCurrency !== serviceCurrency;
      const hasPaymentAmount =
        isCrossCurrency &&
        amountPayment != null &&
        Number.isFinite(amountPayment) &&
        amountPayment > 0;
      out.push({
        service_id: serviceId,
        amount_service: round2(amount),
        service_currency: serviceCurrency,
        ...(paymentCurrency ? { payment_currency: paymentCurrency } : {}),
        ...(hasPaymentAmount
          ? {
              amount_payment: round2(amountPayment),
              fx_rate: isCrossCurrency
                ? Number((amountPayment / amount).toFixed(6))
                : undefined,
            }
          : {}),
      });
    }

    return out;
  }, [
    manualServiceAllocationsEnabled,
    allocationServices,
    services,
    serviceAllocationAmountsById,
    serviceAllocationPaymentAmountsById,
    serviceAllocationPaymentCurrencyById,
  ]);

  /* ===== Payments (múltiples líneas) ===== */
  const [paymentLines, setPaymentLines] = useState<PaymentDraft[]>(() => {
    if (Array.isArray(initialPayments) && initialPayments.length > 0) {
      const hasPerLineFee = initialPayments.some(
        (p) =>
          p.fee_mode === "FIXED" ||
          p.fee_mode === "PERCENT" ||
          (typeof p.fee_amount === "number" &&
            Math.abs(p.fee_amount) > DEBT_TOLERANCE),
      );
      return initialPayments.map((p, idx) => ({
        key: uid(),
        amount: p.amount != null ? String(p.amount) : "",
        payment_method_id:
          p.payment_method_id != null ? Number(p.payment_method_id) : null,
        account_id: p.account_id ?? null,
        payment_method_text: p.payment_method_text ?? null,
        account_text: p.account_text ?? null,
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
            : !hasPerLineFee &&
                idx === 0 &&
                initialFeeAmount != null &&
                Math.abs(initialFeeAmount) > DEBT_TOLERANCE
              ? "FIXED"
              : "NONE",
        fee_value:
          p.fee_mode === "FIXED" || p.fee_mode === "PERCENT"
            ? String(p.fee_value ?? 0)
            : !hasPerLineFee &&
                idx === 0 &&
                initialFeeAmount != null &&
                Math.abs(initialFeeAmount) > DEBT_TOLERANCE
              ? String(initialFeeAmount)
              : "",
        fee_label: normalizeReceiptAdjustmentLabel(
          p.fee_label ?? DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
        ),
        operator_id: p.operator_id ?? null,
        client_id: p.client_id ?? null,
        client_credit_mode:
          p.client_credit_mode === "CREDIT" ? "CREDIT" : "DEBIT",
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
        client_id: null,
        client_credit_mode: "DEBIT",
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
      const addsCredit =
        line.client_credit_mode === "CREDIT" &&
        isClientCreditPayment(line.payment_method_id);
      acc[line.key] = round2((addsCredit ? 0 : Math.max(0, amount)) + fee);
    }
    return acc;
  }, [paymentLines, paymentLineFeeByKey, isClientCreditPayment]);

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

  const amountReceived = useMemo(
    () => formatCurrencyBreakdown(paymentsAmountByCurrency),
    [paymentsAmountByCurrency],
  );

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
  const [conversionEnabled, setConversionEnabled] = useState(
    Boolean(
      initialBaseAmount != null ||
        initialBaseCurrency ||
        initialCounterAmount != null ||
        initialCounterCurrency,
    ),
  );
  const allocationPaymentCurrencyOptions = useMemo(() => {
    const set = new Set<string>();
    for (const line of paymentLines) {
      const code = normalizeCurrencyCodeLoose(line.payment_currency);
      if (!code) continue;
      set.add(code);
    }
    if (!set.size && effectiveCurrency) set.add(effectiveCurrency);
    return Array.from(set);
  }, [paymentLines, effectiveCurrency]);

  useEffect(() => {
    if (!allocationServices.length) return;
    setServiceAllocationPaymentCurrencyById((prev) => {
      const fallback =
        allocationPaymentCurrencyOptions[0] || effectiveCurrency || "ARS";
      const next = { ...prev };
      for (const service of allocationServices) {
        const serviceId = service.id_service;
        const existing = normalizeOptionalCurrencyCodeLoose(
          next[serviceId] || "",
        );
        if (existing) continue;
        const serviceCurrency = normalizeCurrencyCodeLoose(
          service.currency || "ARS",
        );
        const preferred = allocationPaymentCurrencyOptions.includes(
          serviceCurrency,
        )
          ? serviceCurrency
          : fallback;
        next[serviceId] = normalizeCurrencyCodeLoose(preferred);
      }
      return next;
    });
  }, [allocationServices, allocationPaymentCurrencyOptions, effectiveCurrency]);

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
        client_id: null,
        client_credit_mode: "DEBIT",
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
        l.key === key
          ? {
              ...l,
              payment_currency: nextCurrency,
              credit_account_id:
                l.payment_currency === nextCurrency
                  ? l.credit_account_id
                  : null,
            }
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

  const [creditOptions, setCreditOptions] = useState<
    Record<string, CreditAccountOption[]>
  >({});
  // Una misma consulta sirve para varias líneas. Al cambiar de moneda o
  // titular se cancela la consulta anterior y se descarta cualquier respuesta tardía.
  const queries = paymentLines
    .map(creditAccountQuery)
    .filter(Boolean)
    .sort()
    .join("|");
  useEffect(() => {
    setCreditOptions({});
    if (!token || !visible || !queries) return;
    const controller = new AbortController();
    for (const query of new Set(queries.split("|"))) {
      void (async () => {
        try {
          const response = await authFetch(
            CREDIT_ACCOUNTS_ENDPOINT + "?" + query,
            { cache: "no-store", signal: controller.signal },
            token,
          );
          const data = await safeJson<{ items?: unknown[]; error?: string }>(
            response,
          );
          if (!response.ok || !Array.isArray(data?.items))
            throw new Error(
              data?.error || "No se pudieron cargar las cuentas corrientes.",
            );
          if (controller.signal.aborted) return;
          const options = accountsForQuery(query, data.items);
          setCreditOptions((prev) => ({ ...prev, [query]: options }));
          if (options.length === 1) {
            setPaymentLines((prev) =>
              prev.map((line) =>
                creditAccountQuery(line) === query && !line.credit_account_id
                  ? { ...line, credit_account_id: options[0].id_credit_account }
                  : line,
              ),
            );
          }
        } catch (err) {
          if (controller.signal.aborted) return;
          setCreditOptions((prev) => ({ ...prev, [query]: [] }));
          toast.error(
            err instanceof Error
              ? err.message
              : "Error al cargar las cuentas corrientes.",
          );
        }
      })();
    }
    return () => controller.abort();
  }, [token, visible, queries]);

  const setPaymentLineMethod = (key: string, methodId: number | null) => {
    const method = paymentMethodsUi.find((m) => m.id_method === methodId);
    const isOperatorCredit = isOperatorCreditPayment(methodId);
    const isClientCredit = isClientCreditPayment(methodId);

    setPaymentLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;

        if (isOperatorCredit) {
          return {
            ...l,
            payment_method_id: methodId,
            account_id: null,
            client_id: null,
            client_credit_mode: "DEBIT",
            credit_account_id: l.operator_id ? l.credit_account_id : null,
          };
        }

        if (isClientCredit) {
          return {
            ...l,
            payment_method_id: methodId,
            account_id: null,
            operator_id: null,
            client_credit_mode:
              l.client_credit_mode === "CREDIT" ? "CREDIT" : "DEBIT",
            credit_account_id: l.client_id ? l.credit_account_id : null,
          };
        }

        // no crédito: limpiar campos de crédito
        if (!method?.requires_account) {
          return {
            ...l,
            payment_method_id: methodId,
            account_id: null,
            operator_id: null,
            client_id: null,
            client_credit_mode: "DEBIT",
            credit_account_id: null,
          };
        }

        return {
          ...l,
          payment_method_id: methodId,
          operator_id: null,
          client_id: null,
          client_credit_mode: "DEBIT",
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

  useEffect(() => {
    if (!paymentMethodsUi.length && !accountsTyped.length) return;

    setPaymentLines((prev) => {
      let changed = false;
      const next = prev.map((line) => {
        let resolved = line;

        if (line.payment_method_id == null && line.payment_method_text) {
          const methodNeedle = normalizeMethodName(line.payment_method_text);
          const method = paymentMethodsUi.find(
            (item) => normalizeMethodName(item.name || "") === methodNeedle,
          );
          if (method) {
            resolved = { ...resolved, payment_method_id: method.id_method };
            changed = true;
          }
        }

        if (line.account_id == null && line.account_text) {
          const accountNeedle = normalizeMethodName(line.account_text);
          const account = accountsTyped.find(
            (item) =>
              normalizeMethodName(item.display_name || item.name || "") ===
                accountNeedle ||
              normalizeMethodName(item.name || "") === accountNeedle,
          );
          if (account) {
            resolved = { ...resolved, account_id: account.id_account };
            changed = true;
          }
        }

        return resolved;
      });

      return changed ? next : prev;
    });
  }, [accountsTyped, paymentMethodsUi]);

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
          ? {
              ...l,
              operator_id: operatorId,
              client_id: null,
              client_credit_mode: "DEBIT",
              credit_account_id: null,
            }
          : l,
      ),
    );
  };

  const setPaymentLineClient = (key: string, clientId: number | null) => {
    setPaymentLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              client_id: clientId,
              operator_id: null,
              credit_account_id: null,
            }
          : l,
      ),
    );
  };

  const setPaymentLineClientCreditMode = (
    key: string,
    mode: "DEBIT" | "CREDIT",
  ) => {
    setPaymentLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, client_credit_mode: mode } : l)),
    );
  };

  /* ===== Detalle de pago para PDF ===== */
  const initialPdfItemsPayload = decodeReceiptPdfItemsPayload(
    initialPaymentDescription,
  );
  const [paymentDescription, setPaymentDescriptionState] = useState(
    initialPdfItemsPayload.paymentDetail,
  );
  const [paymentDescriptionDirty, setPaymentDescriptionDirty] = useState(
    Boolean(
      initialPdfItemsPayload.paymentDetail &&
        !hasAutoDebtSuffix(initialPdfItemsPayload.paymentDetail),
    ),
  );
  const [manualPdfItemsEnabled, setManualPdfItemsEnabled] = useState(
    initialPdfItemsPayload.items.length > 0 ||
      initialPdfItemsPayload.freeText.length > 0,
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

      const isOperatorCredit = isOperatorCreditPayment(l.payment_method_id);
      const isClientCredit = isClientCreditPayment(l.payment_method_id);

      const m = paymentMethodsUi.find(
        (pm) => pm.id_method === l.payment_method_id,
      );
      const mName = isOperatorCredit
        ? OPERATOR_CREDIT_METHOD_LABEL
        : isClientCredit
          ? CLIENT_CREDIT_METHOD_LABEL
          : m?.name || "Método";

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
      Math.abs(line.fee) > DEBT_TOLERANCE
        ? `${line.label}: ${fmt(line.amount + line.fee)} ${line.currency} (Ajuste ${fmt(line.fee)})`
        : `${line.label}: ${fmt(line.amount)} ${line.currency}`,
    );

    return parts.join(" + ");
  }, [
    paymentLines,
    paymentMethodsUi,
    effectiveCurrency,
    paymentLineFeeByKey,
    isOperatorCreditPayment,
    isClientCreditPayment,
  ]);

  /* ===== Conversión (opcional) ===== */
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

  useEffect(() => {
    if (!token || !selectedBookingId || mode !== "booking") {
      setBookingReceipts([]);
      setBookingReceiptsLoaded(false);
      return;
    }

    const ac = new AbortController();
    let alive = true;
    setBookingReceiptsLoaded(false);

    (async () => {
      try {
        const qs = new URLSearchParams();
        qs.set("bookingId", String(selectedBookingId));
        let debugDebt = false;
        if (typeof window !== "undefined") {
          try {
            const params = new URLSearchParams(window.location.search);
            const queryEnabled = params.get("debugDebt") === "1";
            const storageEnabled = ["1", "true", "on"].includes(
              String(window.localStorage.getItem("ofistur:debugDebt") || "")
                .trim()
                .toLowerCase(),
            );
            debugDebt = queryEnabled || storageEnabled;
          } catch {
            debugDebt = false;
          }
        }
        if (debugDebt) qs.set("debugDebt", "1");

        const res = await authFetch(
          `/api/receipts?${qs.toString()}`,
          { cache: "no-store", signal: ac.signal },
          token,
        );
        if (!res.ok) throw new Error("fetch failed");
        const json = await safeJson<unknown>(res);
        if (debugDebt && isRecord(json) && isRecord(json.debug_debt)) {
          console.warn("[debt-debug][receipt-form]", json.debug_debt);
        }
        const list = asArray<ReceiptForDebt>(json);
        if (alive && json) {
          setBookingReceipts(list);
          setBookingReceiptsLoaded(true);
        }
      } catch {
        if (alive) setBookingReceipts([]);
      }
    })();

    return () => {
      alive = false;
      ac.abort();
    };
  }, [token, selectedBookingId, mode]);

  useEffect(() => {
    if (!token) {
      setInheritedUseBookingSaleTotal(false);
      setBillingBreakdownMode("auto");
      setCalcConfigLoaded(false);
      return;
    }

    const ac = new AbortController();
    let alive = true;
    setCalcConfigLoaded(false);

    (async () => {
      try {
        const res = await authFetch(
          "/api/service-calc-config",
          { cache: "no-store", signal: ac.signal },
          token,
        );
        if (!res.ok) throw new Error("fetch failed");
        const json = await safeJson<{
          use_booking_sale_total?: unknown;
          billing_breakdown_mode?: unknown;
          receipt_service_selection_mode?: unknown;
        }>(res);
        if (alive && json) {
          setCalcConfigLoaded(true);
          setInheritedUseBookingSaleTotal(
            Boolean(json?.use_booking_sale_total),
          );
          setBillingBreakdownMode(
            String(json?.billing_breakdown_mode || "auto").toLowerCase() ===
              "manual"
              ? "manual"
              : "auto",
          );
          setReceiptServiceSelectionMode(
            normalizeReceiptServiceSelectionMode(
              json?.receipt_service_selection_mode,
            ),
          );
        }
      } catch {
        if (alive) {
          setInheritedUseBookingSaleTotal(false);
          setBillingBreakdownMode("auto");
          setReceiptServiceSelectionMode("required");
        }
      }
    })();

    return () => {
      alive = false;
      ac.abort();
    };
  }, [token]);

  useEffect(() => {
    if (!token || !selectedBookingId || mode !== "booking") {
      setBookingSaleTotals({});
      setBookingSaleOverride(null);
      setBookingContextLoaded(false);
      return;
    }

    const ac = new AbortController();
    let alive = true;
    setBookingContextLoaded(false);

    (async () => {
      try {
        const res = await authFetch(
          `/api/bookings/${selectedBookingId}`,
          { cache: "no-store", signal: ac.signal },
          token,
        );
        if (!res.ok) throw new Error("fetch failed");
        const json = await safeJson<{
          sale_totals?: unknown;
          use_booking_sale_total_override?: unknown;
        }>(res);

        if (!alive || !json) return;

        setBookingContextLoaded(true);
        const totals = normalizeSaleTotalsLoose(json?.sale_totals);
        const overrideRaw = json?.use_booking_sale_total_override;
        const override = typeof overrideRaw === "boolean" ? overrideRaw : null;

        setBookingSaleTotals(totals);
        setBookingSaleOverride(override);
      } catch {
        if (!alive) return;
        setBookingSaleTotals({});
        setBookingSaleOverride(null);
      }
    })();

    return () => {
      alive = false;
      ac.abort();
    };
  }, [token, selectedBookingId, mode]);

  const deposits = useMemo(
    () =>
      clientDeposits(
        paymentLines.map((line) => ({
          ...line,
          amount: parseAmountInput(line.amount),
          payment_currency: line.payment_currency || effectiveCurrency,
        })),
      ),
    [paymentLines, effectiveCurrency],
  );
  const paymentAvailableForAllocationByCurrency = useMemo(() => {
    return buildServiceAllocationAvailabilityByCurrency({
      credit_added_by_currency: deposits,
      amount: paymentsTotalNum || (suggestions?.base ?? 0),
      amount_currency: effectiveCurrency,
      payment_fee_amount: paymentsFeeTotalNum,
      base_amount: conversionEnabled ? parseAmountInput(baseAmount) : null,
      base_currency: conversionEnabled ? baseCurrency || null : null,
      payments: paymentLines.map((line) => ({
        amount: parseAmountInput(line.amount) ?? 0,
        payment_currency: line.payment_currency || effectiveCurrency,
        fee_amount: paymentLineFeeByKey[line.key] ?? calcPaymentLineFee(line),
      })),
    });
  }, [
    deposits,
    paymentsTotalNum,
    suggestions,
    effectiveCurrency,
    paymentsFeeTotalNum,
    conversionEnabled,
    baseAmount,
    baseCurrency,
    paymentLines,
    paymentLineFeeByKey,
  ]);
  const applyServiceAllocationPreset = useCallback(
    (preset: ServiceAllocationPresetMode) => {
      if (!allocationServices.length) {
        toast.error("Seleccioná servicios para poder asignar montos.");
        return;
      }

      if (preset === "manual") {
        setServiceAllocationPresetMode("manual");
        setManualServiceAllocationsEnabled(true);
        return;
      }

      const nextAmounts: Record<number, string> = {};
      const nextPaymentAmounts: Record<number, string> = {};
      const nextPaymentCurrencies: Record<number, string> = {};
      const fallbackPaymentCurrency =
        allocationPaymentCurrencyOptions[0] || effectiveCurrency || "ARS";

      if (preset === "use_costs") {
        let hasAnyCost = false;
        for (const service of allocationServices) {
          const cost = round2(Math.max(0, toNum(service.cost_price)));
          if (cost <= 0) continue;
          if (!bookingSaleMode) {
            const row = balanceRows.find((r) => r.id === service.id_service);
            if (!row || cost > round2(row.sale - row.paid) + DEBT_TOLERANCE) {
              toast.error(
                "Hay costos superiores al saldo del servicio. Ajustá los importes manualmente.",
              );
              return;
            }
          }
          hasAnyCost = true;
          nextAmounts[service.id_service] = String(cost);
          const serviceCurrency = normalizeCurrencyCodeLoose(
            service.currency || "ARS",
          );
          const paymentCurrency = normalizeCurrencyCodeLoose(
            serviceAllocationPaymentCurrencyById[service.id_service] ||
              fallbackPaymentCurrency,
          );
          nextPaymentCurrencies[service.id_service] = paymentCurrency;
          if (serviceCurrency === paymentCurrency) {
            nextPaymentAmounts[service.id_service] = String(cost);
          }
        }
        if (!hasAnyCost) {
          toast.error(
            "No hay costos cargados para los servicios seleccionados.",
          );
          return;
        }
      } else if (preset === "split_payment") {
        const currency = fallbackPaymentCurrency;
        const total = round2(
          Math.max(0, paymentAvailableForAllocationByCurrency[currency] || 0),
        );
        if (total <= 0) {
          toast.error("No hay monto de pago disponible para dividir.");
          return;
        }

        if (
          allocationServices.some(
            (service) =>
              normalizeCurrencyCodeLoose(service.currency || "ARS") !==
              currency,
          )
        ) {
          toast.error(
            "Para dividir entre monedas distintas, indicá los importes manualmente.",
          );
          return;
        }
        const shares = splitWithinBalances(
          total,
          allocationServices.map((service) => {
            if (bookingSaleMode) return total;
            const row = balanceRows.find(
              (row) => row.id === service.id_service,
            );
            return row ? row.sale - row.paid : 0;
          }),
        );
        if (!shares || total > (remaining[currency] ?? 0) + DEBT_TOLERANCE) {
          toast.error(
            "El pago supera el saldo disponible. Revisá los importes antes de dividir.",
          );
          return;
        }
        allocationServices.forEach((service, idx) => {
          const amount = shares[idx];
          nextAmounts[service.id_service] = String(Math.max(0, amount));
          nextPaymentAmounts[service.id_service] = String(Math.max(0, amount));
          nextPaymentCurrencies[service.id_service] = currency;
        });
      }

      setServiceAllocationAmountsById(nextAmounts);
      setServiceAllocationPaymentAmountsById(nextPaymentAmounts);
      setServiceAllocationPaymentCurrencyById(nextPaymentCurrencies);
      setServiceAllocationPresetMode(preset);
      setManualServiceAllocationsEnabled(true);
    },
    [
      balanceRows,
      bookingSaleMode,
      remaining,
      allocationServices,
      allocationPaymentCurrencyOptions,
      effectiveCurrency,
      paymentAvailableForAllocationByCurrency,
      serviceAllocationPaymentCurrencyById,
      toNum,
    ],
  );

  const bookingDebtContextReady =
    mode !== "booking" ||
    !selectedBookingId ||
    (!bookingSaleMode && serviceIdsForContext.length === 0) ||
    (bookingReceiptsLoaded && bookingContextLoaded && calcConfigLoaded);

  const editedReceipt = editingReceiptId
    ? bookingReceipts.find((r) => r.id_receipt === editingReceiptId)
    : undefined;
  const currentPaidByCurrency = useMemo(() => {
    const amounts = receiptCustomerAmounts(
      {
        credit_added_by_currency: deposits,
        service_allocations: manualServiceAllocationsEnabled
          ? normalizedServiceAllocationsForPayload
          : [],
        base_amount: conversionEnabled ? parseAmountInput(baseAmount) : null,
        base_currency: conversionEnabled ? baseCurrency : null,
        amount_currency: effectiveCurrency,
        payments: paymentLines.map((line) => ({
          amount: parseAmountInput(line.amount),
          payment_currency: line.payment_currency || effectiveCurrency,
          fee_amount: paymentLineFeeByKey[line.key] ?? calcPaymentLineFee(line),
        })),
      },
      !bookingSaleMode,
    );
    if (editedReceipt?.credit_excess_by_currency) {
      const original = receiptCustomerAmounts(
        { ...editedReceipt, credit_excess_by_currency: undefined },
        !bookingSaleMode,
      );
      for (const [code, value] of Object.entries(
        editedReceipt.credit_excess_by_currency,
      )) {
        amounts[code] = appliedAfterEdit(
          amounts[code] ?? 0,
          original[code] ?? 0,
          value,
        );
      }
    }
    return amounts;
  }, [
    deposits,
    editedReceipt,
    bookingSaleMode,
    manualServiceAllocationsEnabled,
    normalizedServiceAllocationsForPayload,
    conversionEnabled,
    baseAmount,
    baseCurrency,
    paymentLines,
    paymentLineFeeByKey,
    effectiveCurrency,
  ]);

  const debtByCurrency = useMemo(() => {
    const acc: Record<string, number> = {};
    if (!bookingSaleMode && !serviceIdsForContext.length) return acc;
    for (const cur of new Set([
      ...Object.keys(remaining),
      ...Object.keys(currentPaidByCurrency),
    ])) {
      acc[cur] = round2(
        (remaining[cur] || 0) - (currentPaidByCurrency[cur] || 0),
      );
    }
    return acc;
  }, [bookingSaleMode, serviceIdsForContext, remaining, currentPaidByCurrency]);

  const overpaidByCurrency = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const [currency, payment] of Object.entries(currentPaidByCurrency)) {
      const remaining = (debtByCurrency[currency] ?? 0) + payment;
      const excess = newExcess(payment, remaining);
      if (excess > DEBT_TOLERANCE) acc[currency] = excess;
    }
    return acc;
  }, [debtByCurrency, currentPaidByCurrency]);

  const debtSuffix = useMemo(() => {
    if (
      (!bookingSaleMode && !serviceIdsForContext.length) ||
      isBookingSalePending(bookingSaleMode, bookingSaleTotals, services) ||
      !bookingDebtContextReady
    )
      return "";
    const parts = Object.entries(debtByCurrency)
      .filter(([, v]) => v > DEBT_TOLERANCE)
      .map(([cur, v]) => formatDebtLabel(v, cur));
    if (!Object.keys(debtByCurrency).length) return "";
    const scope = hasPendingOutsideSelection
      ? " EN LOS SERVICIOS SELECCIONADOS"
      : "";
    if (!parts.length) return `-NO ADEUDA SALDO${scope}-`;
    return `-ADEUDA ${parts.join(" y ")}${scope}`;
  }, [
    bookingSaleMode,
    bookingSaleTotals,
    services,
    hasPendingOutsideSelection,
    serviceIdsForContext,
    bookingDebtContextReady,
    debtByCurrency,
    formatDebtLabel,
  ]);

  const paymentDescriptionAuto = useMemo(() => {
    if (!paymentSummary.trim()) return "";
    const hasBookingContext =
      !!selectedBookingId &&
      (bookingSaleMode || serviceIdsForContext.length > 0);
    if (hasBookingContext && !bookingDebtContextReady) return paymentSummary;
    const suffix = hasBookingContext ? debtSuffix.trim() : "";
    return suffix ? `${paymentSummary} ${suffix}` : paymentSummary;
  }, [
    paymentSummary,
    selectedBookingId,
    bookingSaleMode,
    serviceIdsForContext,
    bookingDebtContextReady,
    debtSuffix,
  ]);

  useEffect(() => {
    if (editingReceiptId) return;
    setPaymentDescriptionState("");
    setPaymentDescriptionDirty(false);
    setManualPdfItemsEnabled(false);
    setManualPdfItems([]);
  }, [selectedBookingId, mode, editingReceiptId]);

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
    useReceiptSearch({
      token,
      enabled: attachSearchEnabled,
      searchReceipts,
    });
  const [selectedReceiptId, setSelectedReceiptId] = useState<number | null>(
    null,
  );

  /* ===== Validación ===== */
  const [errors, setErrors] = useState<Record<string, string>>({});

  const pendingRequest = React.useRef<{ payload: string; key: string } | null>(
    null,
  );
  const validateCreate = () => {
    const e: Record<string, string> = {};

    if (mode === "booking") {
      if (!selectedBookingId) e.booking = "Elegí una reserva.";
      if (
        receiptServiceSelectionMode === "required" &&
        serviceIdsForContext.length === 0
      )
        e.services = "Seleccioná al menos un servicio.";
      if (
        !bookingSaleMode &&
        receiptServiceSelectionMode !== "booking" &&
        userSelectedServices.length > 0 &&
        selectedServiceCurrencies.length > 1 &&
        !manualServiceAllocationsEnabled
      ) {
        e.service_allocations =
          'Con servicios en múltiples monedas activá "Ajuste por servicio" y cargá la conversión por servicio.';
      }
      if (manualServiceAllocationsEnabled) {
        if (allocationServices.length === 0) {
          e.service_allocations =
            "Seleccioná servicios para poder asignar montos.";
        } else if (normalizedServiceAllocationsForPayload.length === 0) {
          e.service_allocations =
            "Cargá al menos un monto por servicio o desactivá el ajuste manual.";
        } else {
          const missingConversionService =
            normalizedServiceAllocationsForPayload.find((alloc) => {
              const serviceCurrency = normalizeCurrencyCodeLoose(
                alloc.service_currency || "ARS",
              );
              const paymentCurrency = normalizeCurrencyCodeLoose(
                alloc.payment_currency || serviceCurrency,
              );
              if (serviceCurrency === paymentCurrency) return false;
              const amountPayment = toNum(alloc.amount_payment);
              return !Number.isFinite(amountPayment) || amountPayment <= 0;
            });
          if (missingConversionService) {
            const service = allocationServices.find(
              (item) => item.id_service === missingConversionService.service_id,
            );
            const serviceLabel =
              service?.agency_service_id != null
                ? service.agency_service_id
                : "sin número interno";
            e.service_allocations = `Completá el contravalor del servicio N° ${serviceLabel} para validar la conversión por servicio.`;
          }

          const availableByCurrency = paymentAvailableForAllocationByCurrency;

          if (!e.service_allocations) {
            const allocatedByCurrency =
              normalizedServiceAllocationsForPayload.reduce<
                Record<string, number>
              >((acc, alloc) => {
                const serviceCurrency = normalizeCurrencyCodeLoose(
                  alloc.service_currency || "ARS",
                );
                const paymentCurrency = normalizeCurrencyCodeLoose(
                  alloc.payment_currency || serviceCurrency,
                );
                const isCrossCurrency = paymentCurrency !== serviceCurrency;
                const amountPayment = toNum(alloc.amount_payment);
                const amountService = toNum(alloc.amount_service);
                const amount =
                  isCrossCurrency &&
                  Number.isFinite(amountPayment) &&
                  amountPayment > 0
                    ? amountPayment
                    : amountService;
                const code = isCrossCurrency
                  ? paymentCurrency
                  : serviceCurrency;
                acc[code] = round2((acc[code] || 0) + amount);
                return acc;
              }, {});

            for (const [code, allocated] of Object.entries(
              allocatedByCurrency,
            )) {
              const available = availableByCurrency[code] || 0;
              if (allocated - available > DEBT_TOLERANCE) {
                e.service_allocations = `Los montos por servicio exceden el monto disponible en ${code}.`;
                break;
              }
            }
          }
        }
      }
    }

    if (!paymentLines.length) {
      e.payments = "Cargá al menos una línea de pago.";
    } else {
      paymentLines.forEach((l, idx) => {
        const isOperatorCredit = isOperatorCreditPayment(l.payment_method_id);
        const isClientCredit = isClientCreditPayment(l.payment_method_id);
        const isCredit = isOperatorCredit || isClientCredit;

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
          if (fv == null) {
            e[`payment_fee_value_${idx}`] = "Ajuste del cobro inválido.";
          }
          if (l.fee_mode === "PERCENT" && fv != null && Math.abs(fv) > 1000) {
            e[`payment_fee_value_${idx}`] =
              "El porcentaje del ajuste es muy alto.";
          }
        }

        // 👇 clave: 0 es válido, solo invalidamos null/undefined
        if (l.payment_method_id == null)
          e[`payment_method_${idx}`] = "Elegí método.";

        if (isOperatorCredit) {
          const lineCurrencyForError = normalizeCurrencyCodeLoose(
            l.payment_currency || effectiveCurrency,
          );
          if (!l.operator_id) e[`payment_operator_${idx}`] = "Elegí operador.";
          const accountsForOperator =
            creditOptions[creditAccountQuery(l)] ?? [];
          if (!l.credit_account_id) {
            e[`payment_credit_account_${idx}`] =
              accountsForOperator.length === 0
                ? `El operador no tiene cuentas crédito/corriente en ${
                    lineCurrencyForError || "esta moneda"
                  }.`
                : "Elegí la cuenta crédito/corriente.";
          }
        }

        if (isClientCredit) {
          const lineCurrencyForError = normalizeCurrencyCodeLoose(
            l.payment_currency || effectiveCurrency,
          );
          if (!l.client_id)
            e[`payment_client_${idx}`] = "Elegí cliente pagador.";
          const accountsForClient = creditOptions[creditAccountQuery(l)] ?? [];
          if (!l.credit_account_id) {
            e[`payment_credit_account_${idx}`] =
              accountsForClient.length === 0
                ? `El cliente no tiene cuentas crédito/corriente en ${
                    lineCurrencyForError || "esta moneda"
                  }.`
                : "Elegí la cuenta crédito/corriente.";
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

    const counterNum = parseAmountInput(counterAmount);
    if (conversionEnabled && counterAmount.trim() !== "") {
      if (!counterNum || counterNum <= 0) {
        e.counter = "Ingresá un contravalor válido.";
      } else if (!counterCurrency) {
        e.counter = "Elegí la moneda del contravalor.";
      }
    }

    if (!amountWords.trim()) e.amountWords = "Ingresá el importe en palabras.";
    if (!paymentDescription.trim())
      e.paymentDescription =
        "Agregá el detalle del método de pago (para el PDF).";
    if (
      manualPdfItemsEnabled &&
      normalizedManualPdfItems.length === 0 &&
      !manualPdfFreeText.trim()
    ) {
      e.pdf_items =
        "Cargá al menos un ítem manual, un texto libre, o desactivá la carga manual del PDF.";
    }

    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const validateAttach = () => {
    const e: Record<string, string> = {};
    if (!selectedReceiptId) e.receipt = "Elegí un recibo.";
    if (!selectedBookingId) e.booking = "Elegí una reserva.";
    if (
      receiptServiceSelectionMode === "required" &&
      serviceIdsForContext.length === 0
    )
      e.services = "Seleccioná al menos un servicio.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  /* ===== Submit ===== */
  const [submitting, setSubmitting] = useState(false);

  const handleAttachExisting = async () => {
    if (!token || !selectedReceiptId || !selectedBookingId) return;
    if (onAttachExisting) {
      await onAttachExisting({
        id_receipt: selectedReceiptId,
        bookingId: selectedBookingId,
        serviceIds: serviceIdsForContext,
      });
      return;
    }
    await attachExistingReceipt({
      token,
      receiptId: selectedReceiptId,
      bookingId: selectedBookingId,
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
        const isCredit = isAnyCreditPayment(pmId);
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
          fee_amount:
            Math.abs(feeAmount) > DEBT_TOLERANCE ? feeAmount : undefined,
          fee_label:
            Math.abs(feeAmount) > DEBT_TOLERANCE
              ? normalizeReceiptAdjustmentLabel(l.fee_label)
              : undefined,
          operator_id: l.operator_id ?? null,
          client_id: l.client_id ?? null,
          client_credit_mode:
            l.client_credit_mode === "CREDIT" ? "CREDIT" : "DEBIT",
          credit_account_id: l.credit_account_id ?? null,
        };
      })
      .filter((p) => {
        const pmId = Number(p.payment_method_id ?? NaN);
        const isCredit = isAnyCreditPayment(pmId);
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
    const paymentFeeForPayload =
      Math.abs(finalFee) > DEBT_TOLERANCE ? finalFee : undefined;

    // para los campos legacy: preferí un pago real (>0), sino el primero (puede ser crédito)
    const primaryPayment =
      normalizedPayments.find(
        (p) => !isAnyCreditPayment(p.payment_method_id),
      ) ??
      normalizedPayments[0] ??
      null;

    const single =
      normalizedPayments.length === 1 ? normalizedPayments[0] : null;

    const singleMethodName = single
      ? isOperatorCreditPayment(single.payment_method_id)
        ? OPERATOR_CREDIT_METHOD_LABEL
        : isClientCreditPayment(single.payment_method_id)
          ? CLIENT_CREDIT_METHOD_LABEL
          : paymentMethodsUi.find(
              (m) => m.id_method === single.payment_method_id,
            )?.name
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

    let allowClientCreditExcess = false;
    let clientCreditClientId: number | undefined;
    if (
      mode === "booking" &&
      selectedBookingId &&
      !editingReceiptId &&
      bookingDebtContextReady &&
      Object.keys(overpaidByCurrency).length > 0
    ) {
      const selectedClientIds = clientIds.filter(
        (id): id is number => typeof id === "number" && Number.isFinite(id),
      );
      if (!selectedClientIds.length) {
        toast.error(
          "Para registrar excedente en cuenta crédito/corriente, seleccioná al menos un pax.",
        );
        return;
      }

      const overpaidLabel = Object.entries(overpaidByCurrency)
        .map(([currency, amount]) => formatDebtLabel(amount, currency))
        .join(" y ");
      const targetClient = selectedClientIds[0];
      const confirmed = window.confirm(
        `El cobro excede el saldo pendiente en ${overpaidLabel}. Si agregás otros servicios, tendrás que aplicar el crédito por separado. ¿Querés dejar ese excedente en la cuenta crédito/corriente del pax seleccionado (ID ${targetClient})?`,
      );
      if (!confirmed) {
        return;
      }

      allowClientCreditExcess = true;
      clientCreditClientId = targetClient;
    }

    const apiBody: ReceiptPayload = {
      ...(mode === "booking" && selectedBookingId
        ? {
            booking: { id_booking: selectedBookingId },
            serviceIds: serviceIdsForContext,
            serviceAllocations: manualServiceAllocationsEnabled
              ? normalizedServiceAllocationsForPayload
              : [],
            service_allocations: manualServiceAllocationsEnabled
              ? normalizedServiceAllocationsForPayload
              : [],
            ...(allowClientCreditExcess
              ? {
                  allow_client_credit_excess: true,
                  client_credit_client_id: clientCreditClientId,
                }
              : {}),
          }
        : {}),

      issue_date: issueDate || undefined,
      concept: (concept ?? "").trim(),
      amount: payloadAmount,
      amountString: amountWords.trim(),
      amountCurrency: payloadAmountCurrency,

      payment_fee_amount: paymentFeeForPayload,

      clientIds: clientIds.filter(
        (v): v is number => typeof v === "number" && Number.isFinite(v),
      ),

      payment_method:
        singleMethodName ||
        (normalizedPayments.length > 1 ? "Múltiples" : undefined),
      account: singleAccountName,

      payment_method_id: primaryPayment?.payment_method_id ?? undefined,
      account_id: primaryPayment?.account_id ?? undefined,

      payments: normalizedPayments,

      currency:
        encodeReceiptPdfItemsPayload({
          paymentDetail: paymentDescription?.trim() || "",
          items: normalizedManualPdfItems,
          freeText: manualPdfFreeText,
          enabled: manualPdfItemsEnabled,
        }) || undefined,

      base_amount: payloadBaseAmount ?? (editingReceiptId ? null : undefined),
      base_currency:
        payloadBaseCurrency ?? (editingReceiptId ? null : undefined),
      counter_amount:
        payloadCounterAmount ?? (editingReceiptId ? null : undefined),
      counter_currency:
        payloadCounterCurrency ?? (editingReceiptId ? null : undefined),
    };

    setSubmitting(true);
    try {
      if (!editingReceiptId) {
        const payload = JSON.stringify(apiBody);
        if (pendingRequest.current?.payload !== payload) {
          pendingRequest.current = { payload, key: crypto.randomUUID() };
        }
        apiBody.request_key = pendingRequest.current.key;
      }
      await onSubmit(apiBody);
      pendingRequest.current = null;
      toast.success(
        editingReceiptId
          ? "Recibo actualizado correctamente."
          : "Recibo creado correctamente.",
      );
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
      className="mb-6 overflow-auto rounded-3xl border border-white/10 bg-white/10 text-sky-950 shadow-md shadow-sky-950/10 dark:text-white"
    >
      <ReceiptHeader
        visible={visible}
        onToggle={() => setVisible(!visible)}
        editingReceiptId={editingReceiptId}
        action={action}
        mode={mode}
        selectedBookingDisplayId={selectedBookingDisplayId}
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
              className="space-y-5 px-4 pb-6 pt-4 md:px-6"
            >
              {editedReceipt?.credit_excess_by_currency && (
                <p className="text-sm">
                  Este recibo dejó{" "}
                  {formatCurrencyBreakdown(
                    editedReceipt.credit_excess_by_currency,
                  )}{" "}
                  en cuenta corriente. Si reducís el cobro, se descontará
                  primero de ese crédito.
                </p>
              )}
              <ContextSection
                attachEnabled={attachEnabled}
                action={action}
                setAction={setAction}
                hideContext={hideContextSection}
                issueDate={issueDate}
                setIssueDate={setIssueDate}
                canToggleAgency={canToggleAgency}
                mode={mode}
                setMode={setMode}
                clearBookingContext={clearBookingContext}
                forcedBookingMode={forcedBookingMode}
                bookingId={bookingId}
                selectedBookingDisplayId={selectedBookingDisplayId}
                bookingQuery={bookingQuery}
                setBookingQuery={setBookingQuery}
                bookingOptions={bookingOptions}
                loadingBookings={loadingBookings}
                selectedBookingId={selectedBookingId}
                setSelectedBookingId={setSelectedBookingId}
                services={services}
                loadingServices={loadingServices}
                serviceSelectionMode={receiptServiceSelectionMode}
                selectedServiceIds={selectedServiceIds}
                effectiveServiceIds={serviceIdsForContext}
                toggleService={toggleService}
                lockedCurrency={lockedCurrency}
                effectiveCurrency={effectiveCurrency}
                preferPendingAmount={mode === "booking" && !bookingSaleMode}
                errors={errors}
                formatNum={formatNum}
              />

              <AttachReceiptSection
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
                <CreateReceiptFields
                  token={token}
                  isOperatorCreditPayment={isOperatorCreditPayment}
                  isClientCreditPayment={isClientCreditPayment}
                  clientsCount={clientsCount}
                  clientIds={clientIds}
                  onIncClient={onIncClient}
                  onDecClient={onDecClient}
                  setClientAt={setClientAt}
                  excludeForIndex={excludeForIndex}
                  amountReceived={amountReceived}
                  lockedCurrency={lockedCurrency}
                  loadingPicks={loadingPicks}
                  currencies={currenciesTyped}
                  effectiveCurrency={effectiveCurrency}
                  currencyOverride={currencyOverride}
                  conversionEnabled={conversionEnabled}
                  setConversionEnabled={setConversionEnabled}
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
                  setPaymentLineClient={setPaymentLineClient}
                  setPaymentLineClientCreditMode={
                    setPaymentLineClientCreditMode
                  }
                  setPaymentLineCreditAccount={setPaymentLineCreditAccount}
                  operators={operators}
                  creditOptions={creditOptions}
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
                  showServiceAllocationSection={mode === "booking"}
                  allocationServices={allocationServices}
                  manualServiceAllocationsEnabled={
                    manualServiceAllocationsEnabled
                  }
                  setManualServiceAllocationsEnabled={
                    setManualServiceAllocationsEnabled
                  }
                  serviceAllocationAmountsById={serviceAllocationAmountsById}
                  setServiceAllocationAmount={setServiceAllocationAmount}
                  serviceAllocationPaymentAmountsById={
                    serviceAllocationPaymentAmountsById
                  }
                  setServiceAllocationPaymentAmount={
                    setServiceAllocationPaymentAmount
                  }
                  serviceAllocationPaymentCurrencyById={
                    serviceAllocationPaymentCurrencyById
                  }
                  setServiceAllocationPaymentCurrency={
                    setServiceAllocationPaymentCurrency
                  }
                  allocationPaymentCurrencyOptions={
                    allocationPaymentCurrencyOptions
                  }
                  selectedServiceCurrencies={selectedServiceCurrencies}
                  serviceAllocationPresetMode={serviceAllocationPresetMode}
                  applyServiceAllocationPreset={applyServiceAllocationPreset}
                  paymentAvailableForAllocationByCurrency={
                    paymentAvailableForAllocationByCurrency
                  }
                  errors={errors}
                />
              )}

              {/* ACTION BAR */}
              <div className="sticky bottom-2 z-10 flex justify-end gap-3">
                {onCancel && (
                  <button
                    type="button"
                    onClick={onCancel}
                    className="rounded-full bg-sky-950/10 px-6 py-2 text-sky-950 shadow-sm shadow-sky-950/20 transition active:scale-[0.98] dark:bg-white/10 dark:text-white"
                  >
                    Cancelar
                  </button>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting}
                  className={`rounded-full px-6 py-2 shadow-sm shadow-sky-950/20 transition active:scale-[0.98] ${
                    submitting
                      ? "cursor-not-allowed bg-sky-950/20 text-white/60 dark:bg-white/5 dark:text-white/40"
                      : "bg-sky-100 text-sky-950 dark:bg-white/10 dark:text-white"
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
