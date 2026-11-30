// src/components/groups/payments/GroupOperatorPaymentForm.tsx
"use client";

import { motion, AnimatePresence } from "framer-motion";
import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { Operator, Service } from "@/types";
import {
  resolveGroupFinanceContextAgencyId,
  resolveGroupFinanceContextId,
  type GroupFinanceContext,
} from "@/components/groups/finance/contextTypes";
import { toast } from "react-toastify";
import Spinner from "@/components/Spinner";
import OperatorPicker from "@/components/operators/OperatorPicker";
import { authFetch } from "@/utils/authFetch";
import { loadFinancePicks } from "@/utils/loadFinancePicks";
import { parseAmountInput } from "@/utils/receipts/receiptForm";
import {
  DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
  RECEIPT_ADJUSTMENT_LABELS,
  normalizeReceiptAdjustmentLabel,
} from "@/utils/receipts/paymentAdjustments";
import { formatMoneyInput, shouldPreferDotDecimal } from "@/utils/moneyInput";
import {
  getOrCreateOperationRequestKey,
  storeInvoiceRequestKey,
} from "@/utils/invoiceRequestKey";
import {
  getOperatorPaymentAllocatableAmount,
  shouldConfirmFullExcessWithServices,
} from "@/utils/investments/allocations";
import ServiceAllocationsEditor, {
  type AllocationSummary,
  type AllocationPayload,
  type ExcessAction,
  type ExcessMissingAccountAction,
} from "@/components/investments/ServiceAllocationsEditor";
import type {
  GroupPaymentExcess,
  InvestmentItem as GroupOperatorPaymentItem,
} from "@/components/groups/payments/GroupOperatorPaymentCard";

/* ========= Helpers ========= */
const norm = (s: string) =>
  (s || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const uniqSorted = (arr: string[]) => {
  const seen = new Map<string, string>();
  for (const raw of arr) {
    if (!raw) continue;
    const key = norm(raw);
    if (!seen.has(key)) seen.set(key, String(raw).trim());
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, "es"));
};

async function safeJson<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

const hasIdAccount = (v: unknown): v is { id_account: number } =>
  isRecord(v) && typeof v.id_account === "number";

const getNum = (o: Record<string, unknown>, k: string): number | undefined => {
  const v = o[k];
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) {
    return Number(v);
  }
  return undefined;
};

const getStr = (o: Record<string, unknown>, k: string): string | undefined => {
  const v = o[k];
  return typeof v === "string" ? v : undefined;
};

const toPositiveInt = (value: unknown): number | null => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.trunc(parsed);
};

const toAgencyNumber = (value: number | null | undefined): number | null => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.trunc(value);
};

const parseServiceIds = (raw: unknown): number[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n) && n > 0)
    .map((n) => Math.trunc(n));
};

const parseAllocations = (raw: unknown): AllocationPayload[] => {
  if (!Array.isArray(raw)) return [];
  const out: AllocationPayload[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const rec = item as Record<string, unknown>;
    const serviceId = Number(rec.service_id ?? rec.serviceId ?? rec.id_service);
    if (!Number.isFinite(serviceId) || serviceId <= 0) continue;

    const bookingIdRaw = Number(rec.booking_id ?? rec.bookingId);
    const bookingId =
      Number.isFinite(bookingIdRaw) && bookingIdRaw > 0
        ? Math.trunc(bookingIdRaw)
        : undefined;
    const paymentCurrency = String(
      rec.payment_currency ?? rec.paymentCurrency ?? "",
    )
      .trim()
      .toUpperCase();
    const serviceCurrency = String(
      rec.service_currency ?? rec.serviceCurrency ?? "",
    )
      .trim()
      .toUpperCase();
    const amountPayment = Number(rec.amount_payment ?? rec.amountPayment ?? 0);
    const amountService = Number(rec.amount_service ?? rec.amountService ?? 0);
    const fxRaw = rec.fx_rate ?? rec.fxRate;
    const fxRate =
      fxRaw == null || fxRaw === "" ? null : Number.isFinite(Number(fxRaw)) ? Number(fxRaw) : null;

    out.push({
      service_id: Math.trunc(serviceId),
      booking_id: bookingId,
      payment_currency: paymentCurrency || "ARS",
      service_currency: serviceCurrency || "ARS",
      amount_payment: Number.isFinite(amountPayment) ? amountPayment : 0,
      amount_service: Number.isFinite(amountService) ? amountService : 0,
      fx_rate: fxRate,
    });
  }
  return out;
};

const formatAgencyNumber = (value: number | null | undefined): string => {
  const normalized = toAgencyNumber(value);
  return normalized != null ? String(normalized) : "Sin Nº";
};

const getBool = (
  o: Record<string, unknown>,
  k: string,
): boolean | undefined => {
  const v = o[k];
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (s === "true") return true;
    if (s === "false") return false;
  }
  if (typeof v === "number") return v !== 0;
  return undefined;
};

const fromKey = (o: unknown, key: string): unknown[] | null => {
  if (!isRecord(o)) return null;
  const rec = o as Record<string, unknown>;
  const v = rec[key];
  return Array.isArray(v) ? (v as unknown[]) : null;
};

type CreditAccount = {
  id_account: number;
  currency?: string | null;
  currency_code?: string | null;
  iso?: string | null;
};

function extractCreditAccounts(data: unknown): CreditAccount[] {
  const candidates: unknown[] = Array.isArray(data)
    ? data
    : (fromKey(data, "items") ??
      fromKey(data, "data") ??
      fromKey(data, "accounts") ??
      fromKey(data, "rows") ??
      fromKey(data, "results") ??
      (hasIdAccount(data) ? [data] : []));

  const out: CreditAccount[] = [];
  for (const raw of candidates) {
    if (!isRecord(raw)) continue;
    const rec = raw as Record<string, unknown>;

    // Soportar id_credit_account de Prisma
    const id =
      getNum(rec, "id_account") ??
      getNum(rec, "id_credit_account") ??
      getNum(rec, "id") ??
      0;
    if (!id) continue;

    out.push({
      id_account: id, // mapeamos cualquiera de los keys al campo común
      currency: getStr(rec, "currency"),
      currency_code: getStr(rec, "currency_code"),
      iso: getStr(rec, "iso"),
    });
  }
  return out;
}

/* ========= Finance config (tipos) ========= */
type FinanceAccount = {
  id_account: number;
  name: string;
  display_name?: string;
  enabled?: boolean;
  // campos opcionales que algunas APIs ya traen:
  currency?: string | null;
  currency_code?: string | null;
  iso?: string | null;
};

type FinanceMethod = {
  id_method: number;
  name: string;
  enabled?: boolean;
  requires_account?: boolean | null;
};

type FinanceCurrency = { code: string; name?: string; enabled?: boolean };

type FinanceCategory = {
  id_category: number;
  name: string;
  scope: "INVESTMENT" | "OTHER_INCOME";
  enabled?: boolean;
  requires_operator?: boolean;
};

type FinanceConfig = {
  accounts: FinanceAccount[];
  paymentMethods: FinanceMethod[];
  currencies: FinanceCurrency[];
  categories?: FinanceCategory[];
};

type ApiError = { error?: string; message?: string; details?: string };

const getApiErrorMessage = (
  err: ApiError | null | undefined,
  fallback: string,
): string => {
  const error = typeof err?.error === "string" ? err.error.trim() : "";
  const message = typeof err?.message === "string" ? err.message.trim() : "";
  const details = typeof err?.details === "string" ? err.details.trim() : "";
  if (error && details && details !== error) return `${error} (${details})`;
  if (message && details && details !== message) return `${message} (${details})`;
  return error || message || details || fallback;
};

// Estado de verificación de cuenta de crédito del Operador (por moneda)
type CreditAccStatus =
  | "idle"
  | "checking"
  | "exists"
  | "missing"
  | "creating"
  | "error";

/* ========= UI primitives (igual lenguaje que ReceiptForm) ========= */
const Section: React.FC<{
  title: string;
  desc?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, desc, headerRight, children }) => (
  <section className="rounded-2xl border border-sky-300/70 bg-white p-5 shadow-sm shadow-slate-900/10 backdrop-blur-sm dark:border-sky-600/30 dark:bg-sky-950/10">
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h3 className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 md:text-base">
          {title}
        </h3>
        {desc && (
          <p className="mt-1 text-[11px] font-light leading-relaxed text-slate-600 dark:text-slate-400 md:text-xs">
            {desc}
          </p>
        )}
      </div>
      {headerRight && <div className="shrink-0">{headerRight}</div>}
    </div>
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-7">{children}</div>
  </section>
);

const Field: React.FC<{
  id: string;
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}> = ({ id, label, hint, required, children }) => (
  <div className="space-y-2">
    <label
      htmlFor={id}
      className="ml-1 block text-[13px] font-medium text-slate-900 dark:text-slate-100 md:text-sm"
    >
      {label} {required && <span className="text-rose-600">*</span>}
    </label>
    {children}
    {hint && (
      <p
        id={`${id}-hint`}
        className="ml-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 md:text-xs"
      >
        {hint}
      </p>
    )}
  </div>
);

const pillBase =
  "rounded-full border px-3 py-1 text-[11px] font-medium transition-colors md:text-xs";
const pillNeutral =
  "border-sky-300/70 bg-white text-slate-700 dark:border-sky-600/30 dark:bg-sky-950/10 dark:text-slate-200";
const pillOk =
  "border-emerald-300/70 bg-emerald-500/15 text-emerald-700 dark:border-emerald-800/40 dark:text-emerald-300";

const inputBase =
  "w-full rounded-xl border border-slate-300/90 bg-white/95 p-2 px-3 text-slate-900 shadow-sm shadow-sky-100/40 outline-none transition placeholder:font-light focus:border-sky-400 focus:ring-2 focus:ring-sky-200/50 dark:border-slate-600 dark:bg-slate-900/70 dark:text-slate-100 dark:focus:border-sky-500 dark:focus:ring-sky-900/40";

const EXCESS_TOLERANCE = 0.01;
const FINANCE_CATEGORY_TIMEOUT_MS = 12000;
const uid = () => `${Date.now()}_${Math.random().toString(16).slice(2)}`;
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

type PaymentLineDraft = {
  key: string;
  amount: string;
  payment_method: string;
  account: string;
  payment_currency: string;
  fee_mode: "NONE" | "FIXED" | "PERCENT";
  fee_value: string;
  fee_label: string;
};

const calcPaymentLineFee = (line: PaymentLineDraft) => {
  const amount = parseAmountInput(line.amount) ?? 0;
  const value = parseAmountInput(line.fee_value) ?? 0;
  if (line.fee_mode === "NONE") return 0;
  if (amount <= 0) return 0;
  if (value < 0) return 0;
  if (line.fee_mode === "PERCENT") {
    return round2(Math.max(0, amount) * (Math.max(0, value) / 100));
  }
  return round2(Math.max(0, value));
};

/* ========= Categorías ========= */
function parseCategories(raw: unknown): FinanceCategory[] {
  const arr: unknown[] = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.categories)
      ? raw.categories
      : isRecord(raw) && Array.isArray(raw.items)
        ? raw.items
        : [];
  const out: FinanceCategory[] = [];
  for (const el of arr) {
    if (!isRecord(el)) continue;
    const idRaw =
      ("id_category" in el ? el.id_category : undefined) ??
      ("id" in el ? el.id : undefined);
    const id =
      typeof idRaw === "number"
        ? idRaw
        : typeof idRaw === "string"
          ? Number(idRaw)
          : 0;
    const name =
      typeof el.name === "string"
        ? el.name
        : typeof el.label === "string"
          ? el.label
          : "";
    const enabled =
      typeof el.enabled === "boolean"
        ? el.enabled
        : typeof (el as Record<string, unknown>).is_enabled === "boolean"
          ? ((el as Record<string, unknown>).is_enabled as boolean)
          : true;
    const requires_operator =
      getBool(el as Record<string, unknown>, "requires_operator") ??
      getBool(el as Record<string, unknown>, "requiresOperator") ??
      getBool(el as Record<string, unknown>, "needs_operator") ??
      getBool(el as Record<string, unknown>, "needsOperator") ??
      false;
    const rawScope =
      typeof el.scope === "string"
        ? el.scope
        : typeof el.category_scope === "string"
          ? el.category_scope
          : typeof el.applies_to === "string"
            ? el.applies_to
            : "INVESTMENT";
    const scope =
      rawScope.trim().toUpperCase() === "OTHER_INCOME"
        ? "OTHER_INCOME"
        : "INVESTMENT";
    if (id && name)
      out.push({ id_category: id, name, scope, enabled, requires_operator });
  }
  return out;
}

const isOperatorCategoryLegacy = (name: string) => {
  const n = norm(name);
  return n === "operador" || n.startsWith("operador ");
};

// método virtual de crédito
const CREDIT_METHOD = "Crédito operador";

/* ========= Props ========= */
type Props = {
  token: string | null;
  context: GroupFinanceContext;
  groupId?: string;
  groupPassengerId?: number | null;
  groupDepartureId?: number | null;
  availableServices: Service[];
  operators: Operator[];
  editingPayment?: GroupOperatorPaymentItem | null;
  onCancelEdit?: () => void;
  onCreated?: () => void;
};

type OperatorPaymentOption = {
  id_investment: number;
  agency_investment_id?: number | null;
  description: string;
  amount: number;
  payment_fee_amount?: number | null;
  currency: string;
  operator_id?: number | null;
  operator_name?: string | null;
  created_at?: string | null;
  paid_at?: string | null;
  serviceIds?: number[] | null;
  excess_managed?: boolean;
  excess_status?: string;
};

export default function GroupOperatorPaymentForm({
  token,
  context,
  groupId,
  groupPassengerId = null,
  groupDepartureId = null,
  availableServices,
  operators,
  editingPayment = null,
  onCancelEdit,
  onCreated,
}: Props) {
  const contextId = resolveGroupFinanceContextId(context);
  const contextAgencyId = resolveGroupFinanceContextAgencyId(context);
  const [visible, setVisible] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [action, setAction] = useState<"create" | "attach">("create");
  const [paymentQuery, setPaymentQuery] = useState("");
  const [paymentOptions, setPaymentOptions] = useState<OperatorPaymentOption[]>(
    [],
  );
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [selectedPayment, setSelectedPayment] =
    useState<OperatorPaymentOption | null>(null);

  useEffect(() => {
    setAllocationSummary({
      allocations: [],
      assignedTotal: 0,
      missingAmountCount: 0,
      missingFxCount: 0,
      overAssigned: false,
      excess: 0,
    });
    setExcessAction("carry");
    setExcessMissingAccountAction("carry");
    setAttachInitialAllocations([]);
    setAllocationResetKey((k) => k + 1);
  }, [action, selectedPayment?.id_investment]);

  // ====== Finance config + categorías
  const [finance, setFinance] = useState<FinanceConfig | null>(null);
  const [loadingPicks, setLoadingPicks] = useState(false);

  useEffect(() => {
    if (!token) {
      setFinance({ accounts: [], paymentMethods: [], currencies: [] });
      return;
    }
    const ac = new AbortController();
    (async () => {
      try {
        setLoadingPicks(true);
        const picks = await loadFinancePicks(token);
        if (ac.signal.aborted) return;

        const picksCategories: FinanceCategory[] =
          picks.categories
            ?.filter((c) => c.scope === "INVESTMENT")
            .map((c) => ({
              id_category: c.id_category,
              name: c.name,
              scope: c.scope,
              enabled: c.enabled,
              requires_operator: c.requires_operator,
            })) ?? [];

        setFinance({
          accounts: picks.accounts || [],
          paymentMethods: picks.paymentMethods || [],
          currencies: picks.currencies || [],
          categories: picksCategories.length ? picksCategories : undefined,
        });

        void (async () => {
          const categoriesAc = new AbortController();
          const timeoutId = setTimeout(
            () => categoriesAc.abort(),
            FINANCE_CATEGORY_TIMEOUT_MS,
          );
          const abortCategories = () => categoriesAc.abort();
          ac.signal.addEventListener("abort", abortCategories);
          try {
            const catsRes = await authFetch(
              "/api/finance/categories?scope=INVESTMENT",
              { cache: "no-store", signal: categoriesAc.signal },
              token,
            );
            if (!catsRes.ok || categoriesAc.signal.aborted) return;
            const raw = await safeJson<unknown>(catsRes);
            const cats = parseCategories(raw);
            if (!cats.length || categoriesAc.signal.aborted) return;
            setFinance((prev) =>
              prev
                ? {
                    ...prev,
                    categories: cats,
                  }
                : prev,
            );
          } catch {
            // noop: mantenemos categorías de picks
          } finally {
            clearTimeout(timeoutId);
            ac.signal.removeEventListener("abort", abortCategories);
          }
        })();
      } finally {
        if (!ac.signal.aborted) setLoadingPicks(false);
      }
    })();
    return () => ac.abort();
  }, [token]);

  const allCategories = useMemo(
    () =>
      finance?.categories?.filter(
        (c) => c.enabled !== false && c.scope === "INVESTMENT",
      ) ?? [],
    [finance?.categories],
  );
  const operatorCategories = useMemo(
    () =>
      allCategories.filter(
        (c) => c.requires_operator === true || isOperatorCategoryLegacy(c.name),
      ),
    [allCategories],
  );
  const operatorCategorySet = useMemo(
    () => new Set(operatorCategories.map((c) => norm(c.name))),
    [operatorCategories],
  );
  const isOperatorCategory = useCallback(
    (name: string) => {
      const n = norm(name);
      if (!n) return false;
      return operatorCategorySet.has(n) || isOperatorCategoryLegacy(name);
    },
    [operatorCategorySet],
  );

  const paymentMethodOptions = useMemo(
    () =>
      uniqSorted(
        finance?.paymentMethods
          ?.filter((m) => m.enabled !== false)
          .map((m) => m.name) ?? [],
      ),
    [finance?.paymentMethods],
  );

  const requiresAccountMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const m of finance?.paymentMethods || []) {
      if (m.enabled === false) continue;
      map.set(norm(m.name), !!m.requires_account);
    }
    map.set(norm(CREDIT_METHOD), false);
    return map;
  }, [finance?.paymentMethods]);

  const accounts = useMemo(
    () => (finance?.accounts ?? []).filter((a) => a.enabled !== false),
    [finance?.accounts],
  );

  const currencyOptions = useMemo(
    () =>
      uniqSorted(
        finance?.currencies
          ?.filter((c) => c.enabled !== false)
          .map((c) => c.code.toUpperCase()) ?? [],
      ),
    [finance?.currencies],
  );

  const currencyDict = useMemo(() => {
    const d: Record<string, string> = {};
    for (const c of finance?.currencies || []) {
      if (c.enabled !== false) d[c.code.toUpperCase()] = c.name || c.code;
    }
    return d;
  }, [finance?.currencies]);

  useEffect(() => {
    if (action !== "attach") {
      setPaymentQuery("");
      setPaymentOptions([]);
      setSelectedPayment(null);
      setLoadingPayments(false);
      return;
    }
  }, [action]);

  useEffect(() => {
    if (action !== "attach") return;
    if (!token) {
      setLoadingPayments(false);
      return;
    }
    const raw = paymentQuery.trim();
    if (raw.length < 2) {
      setPaymentOptions([]);
      setLoadingPayments(false);
      return;
    }

    let alive = true;
    const controller = new AbortController();
    setLoadingPayments(true);

    const t = setTimeout(() => {
      const scope =
        groupDepartureId && groupDepartureId > 0
          ? `departure:${groupDepartureId}`
          : "group";
      const params = new URLSearchParams();
      if (scope) params.set("scope", scope);
      if (groupPassengerId && groupPassengerId > 0) {
        params.set("passengerId", String(groupPassengerId));
      }
      const endpoint = groupId
        ? `/api/groups/${encodeURIComponent(groupId)}/finance/operator-payments?${params.toString()}`
        : `/api/investments?operatorOnly=1&take=12&q=${encodeURIComponent(raw)}`;

      authFetch(
        endpoint,
        { cache: "no-store", signal: controller.signal },
        token,
      )
        .then(async (res) => {
          if (!res.ok) return [];
          const data = (await safeJson<unknown>(res)) ?? {};
          const items = isRecord(data)
            ? ((data as Record<string, unknown>).items as unknown[])
            : Array.isArray(data)
              ? data
              : [];
          if (!Array.isArray(items)) return [];

          const mapped = items
            .map((it): OperatorPaymentOption | null => {
              if (!isRecord(it)) return null;
              const rec = it as Record<string, unknown>;
              const id = getNum(rec, "id_investment") ?? getNum(rec, "id");
              if (!id) return null;
              const operator =
                isRecord(rec.operator) && rec.operator
                  ? (rec.operator as Record<string, unknown>)
                  : null;
              const serviceIds = Array.isArray(rec.serviceIds)
                ? rec.serviceIds.filter((v) => Number.isFinite(Number(v)))
                : null;
              return {
                id_investment: id,
                agency_investment_id: getNum(rec, "agency_investment_id"),
                description: getStr(rec, "description") || "Pago a operador",
                amount: getNum(rec, "amount") ?? 0,
                payment_fee_amount: getNum(rec, "payment_fee_amount") ?? 0,
                currency: (getStr(rec, "currency") || "ARS").toUpperCase(),
                operator_id:
                  getNum(rec, "operator_id") ??
                  (operator ? getNum(operator, "id_operator") : undefined),
                operator_name: operator ? getStr(operator, "name") : undefined,
                created_at: getStr(rec, "created_at"),
                paid_at: getStr(rec, "paid_at"),
                serviceIds,
                excess_managed: typeof rec.excess_managed === "boolean" ? rec.excess_managed : undefined,
                excess_status: isRecord(rec.excess) ? getStr(rec.excess, "status") : undefined,
              };
            })
            .filter((x): x is OperatorPaymentOption => x !== null);

          if (!groupId) return mapped;
          const q = norm(raw);
          return mapped
            .filter((item) =>
              norm(
                [
                  item.agency_investment_id ?? "",
                  item.id_investment,
                  item.description,
                  item.operator_name ?? "",
                  item.currency,
                  item.amount,
                ].join(" "),
              ).includes(q),
            )
            .slice(0, 12);
        })
        .then((opts) => {
          if (alive) setPaymentOptions(opts);
        })
        .catch(() => {
          if (alive) setPaymentOptions([]);
        })
        .finally(() => {
          if (alive) setLoadingPayments(false);
        });
    }, 250);

    return () => {
      alive = false;
      controller.abort();
      clearTimeout(t);
    };
  }, [action, paymentQuery, token, groupId, groupDepartureId, groupPassengerId]);

  /* ========= Servicios del contexto ========= */
  const servicesFromContext: Service[] = useMemo(() => {
    const embedded = (context as unknown as { services?: Service[] })?.services;
    if (embedded && Array.isArray(embedded) && embedded.length > 0) {
      return embedded;
    }
    return availableServices || [];
  }, [context, availableServices]);

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const selectedServices = useMemo(
    () => servicesFromContext.filter((s) => selectedIds.includes(s.id_service)),
    [servicesFromContext, selectedIds],
  );
  const [allocationSummary, setAllocationSummary] = useState<AllocationSummary>({
    allocations: [],
    assignedTotal: 0,
    missingAmountCount: 0,
    missingFxCount: 0,
    overAssigned: false,
    excess: 0,
  });
  const [excessAction, setExcessAction] = useState<ExcessAction>("carry");
  const [excessMissingAccountAction, setExcessMissingAccountAction] =
    useState<ExcessMissingAccountAction>("carry");
  const [reconcileExcess, setReconcileExcess] = useState(false);
  const [allocationResetKey, setAllocationResetKey] = useState(0);
  const [serviceAllocationsEnabled, setServiceAllocationsEnabled] =
    useState(false);
  const [loadingSelectedPaymentDetail, setLoadingSelectedPaymentDetail] =
    useState(false);
  const [attachInitialAllocations, setAttachInitialAllocations] = useState<
    AllocationPayload[]
  >([]);
  const editingPaymentId = toPositiveInt(editingPayment?.id_investment ?? null);
  const isEditing = editingPaymentId != null;
  const editHydratedRef = useRef<number | null>(null);
  const savedOperator = editingPayment?.operator;
  const savedOperatorId = toPositiveInt(
    editingPayment?.operator_id ?? savedOperator?.id_operator,
  );
  const operatorPickerOptions = useMemo(() => {
    if (
      savedOperatorId == null ||
      savedOperator?.id_operator !== savedOperatorId ||
      operators.some((operator) => operator.id_operator === savedOperatorId)
    ) {
      return operators;
    }
    return [...operators, savedOperator];
  }, [operators, savedOperator, savedOperatorId]);
  const isHistorical = groupId && (
    action === "attach" ? selectedPayment?.excess_managed === false : editingPayment?.excess_managed === false
  );
  const isExcessPending = (
    action === "attach" ? selectedPayment?.excess_status : editingPayment?.excess?.status
  ) === "pending";

  useEffect(() => {
    setReconcileExcess(false);
  }, [action, editingPaymentId, selectedPayment?.id_investment]);

  useEffect(() => {
    if (servicesFromContext.length === 0) return;
    const allIds = servicesFromContext.map((s) => s.id_service);
    setSelectedIds((prev) => prev.filter((id) => allIds.includes(id)));
  }, [servicesFromContext]);

  useEffect(() => {
    if (selectedServices.length === 0) {
      setAllocationSummary({
        allocations: [],
        assignedTotal: 0,
        missingAmountCount: 0,
        missingFxCount: 0,
        overAssigned: false,
        excess: 0,
      });
      setExcessAction("carry");
      setExcessMissingAccountAction("carry");
      setAllocationResetKey((k) => k + 1);
      setAttachInitialAllocations([]);
      setServiceAllocationsEnabled(false);
    }
  }, [selectedServices.length]);

  useEffect(() => {
    if (action !== "attach" || !selectedPayment || !token) {
      setLoadingSelectedPaymentDetail(false);
      setAttachInitialAllocations([]);
      return;
    }

    const availableServiceIds = new Set(
      servicesFromContext.map((service) => service.id_service),
    );
    let alive = true;
    const controller = new AbortController();
    setLoadingSelectedPaymentDetail(true);
    setAttachInitialAllocations([]);

    const endpoint = groupId
      ? `/api/groups/${encodeURIComponent(groupId)}/finance/operator-payments/${selectedPayment.id_investment}`
      : `/api/investments/${selectedPayment.id_investment}?includeAllocations=1`;

    authFetch(
      endpoint,
      { cache: "no-store", signal: controller.signal },
      token,
    )
      .then(async (res) => {
        if (!res.ok) return null;
        return (await safeJson<unknown>(res)) ?? null;
      })
      .then((raw) => {
        if (!alive || !raw) return;
        const root =
          isRecord(raw) && isRecord((raw as Record<string, unknown>).item)
            ? ((raw as Record<string, unknown>).item as Record<string, unknown>)
            : (isRecord(raw) ? (raw as Record<string, unknown>) : null);
        if (!root) return;

        const serviceIds = parseServiceIds(root.serviceIds);
        const allocations = parseAllocations(root.allocations);
        const scopedServiceIds = serviceIds.filter((id) =>
          availableServiceIds.has(id),
        );
        const scopedAllocations = allocations.filter((allocation) =>
          availableServiceIds.has(allocation.service_id),
        );
        if (scopedServiceIds.length > 0) {
          setSelectedIds(scopedServiceIds);
        } else if (scopedAllocations.length > 0) {
          setSelectedIds(scopedAllocations.map((allocation) => allocation.service_id));
        } else {
          setSelectedIds([]);
        }
        setAttachInitialAllocations(scopedAllocations);

        const excessRaw = String(root.excess_action ?? "").toLowerCase();
        setExcessAction(excessRaw === "credit_entry" ? "credit_entry" : "carry");
        const missingRaw = String(
          root.excess_missing_account_action ?? "",
        ).toLowerCase();
        setExcessMissingAccountAction(
          missingRaw === "block" || missingRaw === "create" || missingRaw === "carry"
            ? (missingRaw as ExcessMissingAccountAction)
            : "carry",
        );
        setAllocationResetKey((k) => k + 1);
      })
      .catch((error) => {
        if (!alive) return;
        if ((error as { name?: string }).name === "AbortError") return;
        setAttachInitialAllocations([]);
      })
      .finally(() => {
        if (alive) setLoadingSelectedPaymentDetail(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [action, selectedPayment, token, servicesFromContext, groupId]);

  /* ========= Sugeridos / locks ========= */
  const operatorIdFromSelection = useMemo<number | null>(() => {
    if (selectedServices.length === 0) return null;
    const normalized = selectedServices.map((service) =>
      toPositiveInt(
        (service as unknown as { id_operator?: unknown }).id_operator,
      ),
    );
    const first = normalized[0];
    if (!first) return null;
    const allSame = normalized.every((operatorId) => operatorId === first);
    return allSame ? first : null;
  }, [selectedServices]);

  const allSameCurrency = useMemo<boolean>(() => {
    if (selectedServices.length === 0) return true;
    const set = new Set(
      selectedServices.map((s) => (s.currency || "").toUpperCase()),
    );
    return set.size === 1;
  }, [selectedServices]);

  const lockedSvcCurrency = useMemo<string | null>(() => {
    if (!allSameCurrency || selectedServices.length === 0) return null;
    const code = (selectedServices[0].currency || "").toUpperCase();
    return code || null;
  }, [selectedServices, allSameCurrency]);

  const selectedCurrencies = useMemo(() => {
    const set = new Set(
      selectedServices.map((s) => (s.currency || "").toUpperCase()),
    );
    return Array.from(set).filter(Boolean);
  }, [selectedServices]);

  const suggestedAmount = useMemo<number>(() => {
    return selectedServices.reduce((sum, s) => sum + (s.cost_price ?? 0), 0);
  }, [selectedServices]);

  const formatMoney = useCallback(
    (n: number, cur = "ARS") =>
      new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: cur,
        minimumFractionDigits: 2,
      }).format(n),
    [],
  );

  /* ========= Campos ========= */
  const [category, setCategory] = useState<string>("");
  const [operatorId, setOperatorId] = useState<number | "">("");
  const selectedOperatorId = useMemo(
    () => toPositiveInt(operatorId),
    [operatorId],
  );
  const [currency, setCurrency] = useState<string>("");
  const [paymentLines, setPaymentLines] = useState<PaymentLineDraft[]>([
    {
      key: uid(),
      amount: "",
      payment_method: "",
      account: "",
      payment_currency: "ARS",
      fee_mode: "NONE",
      fee_value: "",
      fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
    },
  ]);
  const [description, setDescription] = useState<string>("");
  const [paidAt, setPaidAt] = useState<string>("");
  const [baseAmount, setBaseAmount] = useState<string>("");
  const [baseCurrency, setBaseCurrency] = useState<string>("");
  const [counterAmount, setCounterAmount] = useState<string>("");
  const [counterCurrency, setCounterCurrency] = useState<string>("");
  const [conversionEnabled, setConversionEnabled] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isEditing) {
      editHydratedRef.current = null;
      return;
    }
    const currentEditId = editingPaymentId;
    if (!currentEditId) return;
    if (editHydratedRef.current === currentEditId) return;
    editHydratedRef.current = currentEditId;

    const paymentCurrency = normalizeCurrencyCodeLoose(
      editingPayment?.currency || lockedSvcCurrency || currencyOptions[0] || "ARS",
    );
    const selectedServiceIds = Array.isArray(editingPayment?.serviceIds)
      ? editingPayment.serviceIds
          .map((id) => toPositiveInt(id))
          .filter((id): id is number => !!id)
      : [];
    const amountRaw = Number(editingPayment?.amount || 0);
    const normalizedAmount = Number.isFinite(amountRaw) && amountRaw > 0 ? amountRaw : 0;
    const paidAtDate =
      typeof editingPayment?.paid_at === "string" && editingPayment.paid_at
        ? editingPayment.paid_at.slice(0, 10)
        : "";
    const baseCur = normalizeCurrencyCodeLoose(
      editingPayment?.base_currency || "",
    );
    const counterCur = normalizeCurrencyCodeLoose(
      editingPayment?.counter_currency || "",
    );

    setVisible(true);
    setAction("create");
    setSelectedIds(selectedServiceIds);
    setOperatorId(savedOperatorId ?? "");
    setCategory(
      typeof editingPayment?.category === "string" && editingPayment.category.trim()
        ? editingPayment.category.trim()
        : operatorCategories[0]?.name || "",
    );
    setDescription(
      typeof editingPayment?.description === "string"
        ? editingPayment.description
        : "",
    );
    setPaidAt(paidAtDate);
    const legacyFee = editingPayment?.payment_fee_amount ?? 0;
    const savedLines = editingPayment?.payments ?? [];
    setPaymentLines(savedLines.length ? savedLines.map((line) => {
      const lineCurrency = line.payment_currency;
      const feeMode = line.fee_mode ?? (line.fee_amount > 0 ? "FIXED" : "NONE");
      return {
        key: uid(),
        amount: formatMoneyInput(String(line.amount), lineCurrency),
        payment_method: line.payment_method,
        account: line.account ?? "",
        payment_currency: lineCurrency,
        fee_mode: feeMode,
        fee_value: String(line.fee_value ?? line.fee_amount),
        fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
      };
    }) : [
      {
        key: uid(),
        amount:
          normalizedAmount > 0
            ? formatMoneyInput(String(normalizedAmount), paymentCurrency)
            : "",
        payment_method:
          typeof editingPayment?.payment_method === "string"
            ? editingPayment.payment_method
            : "",
        account:
          typeof editingPayment?.account === "string"
            ? editingPayment.account
            : "",
        payment_currency: paymentCurrency,
        fee_mode: legacyFee > 0 ? "FIXED" : "NONE",
        fee_value: legacyFee > 0 ? String(legacyFee) : "",
        fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
      },
    ]);
    setCurrency(paymentCurrency);
    setBaseCurrency(baseCur || "");
    setBaseAmount(
      editingPayment?.base_amount != null
        ? formatMoneyInput(
            String(editingPayment.base_amount),
            baseCur || paymentCurrency,
          )
        : "",
    );
    setCounterCurrency(counterCur || "");
    setCounterAmount(
      editingPayment?.counter_amount != null
        ? formatMoneyInput(
            String(editingPayment.counter_amount),
            counterCur || paymentCurrency,
          )
        : "",
    );
    setConversionEnabled(
      editingPayment?.base_amount != null || editingPayment?.counter_amount != null,
    );
    const savedAllocations = parseAllocations(editingPayment?.allocations);
    setAttachInitialAllocations(savedAllocations);
    setServiceAllocationsEnabled(savedAllocations.length > 0);
    setExcessAction(editingPayment?.excess_action ?? "carry");
    setExcessMissingAccountAction(editingPayment?.excess_missing_account_action ?? "carry");
    setAllocationResetKey((k) => k + 1);
  }, [
    isEditing,
    editingPaymentId,
    editingPayment,
    savedOperatorId,
    lockedSvcCurrency,
    currencyOptions,
    operatorCategories,
  ]);

  useEffect(() => {
    if (!isEditing) return;
    setAction("create");
  }, [isEditing]);

  const getOperatorDisplayId = useCallback(
    (id?: number | null) => {
      if (!id) return id ?? null;
      const found = operators.find((o) => o.id_operator === id);
      return found?.agency_operator_id ?? null;
    },
    [operators],
  );

  // Estado verificación/creación de cuenta de crédito
  const [creditAccStatus, setCreditAccStatus] =
    useState<CreditAccStatus>("idle");
  const [creditAccMsg, setCreditAccMsg] = useState<string>("");

  // Auto categoría por defecto
  useEffect(() => {
    if (!category && operatorCategories.length > 0) {
      const preferred =
        operatorCategories.find((c) => norm(c.name) === "operador") ??
        operatorCategories[0];
      setCategory(preferred.name);
    }
  }, [operatorCategories, category]);

  // Si es categoría Operador, incluir el método virtual de crédito.
  const uiPaymentMethodOptions = useMemo(() => {
    if (!isOperatorCategory(category)) return paymentMethodOptions;
    return uniqSorted([...paymentMethodOptions, CREDIT_METHOD]);
  }, [paymentMethodOptions, category, isOperatorCategory]);

  useEffect(() => {
    if (isOperatorCategory(category)) return;
    setPaymentLines((prev) =>
      prev.map((line) =>
        line.payment_method === CREDIT_METHOD
          ? { ...line, payment_method: "" }
          : line,
      ),
    );
  }, [category, isOperatorCategory]);

  useEffect(() => {
    setPaymentLines((prev) => {
      if (prev.length === 0) {
        return [
          {
            key: uid(),
            amount: "",
            payment_method: "",
            account: "",
            payment_currency: normalizeCurrencyCodeLoose(
              lockedSvcCurrency || currencyOptions[0] || "ARS",
            ),
            fee_mode: "NONE",
            fee_value: "",
            fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
          },
        ];
      }
      return prev.map((line) => ({
        ...line,
        payment_currency: normalizeCurrencyCodeLoose(
          line.payment_currency || lockedSvcCurrency || currencyOptions[0] || "ARS",
        ),
      }));
    });
  }, [lockedSvcCurrency, currencyOptions]);

  const paymentLineFeeByKey = useMemo(() => {
    return paymentLines.reduce<Record<string, number>>((acc, line) => {
      acc[line.key] = calcPaymentLineFee(line);
      return acc;
    }, {});
  }, [paymentLines]);

  const paymentsFeeTotalNum = useMemo(
    () =>
      round2(
        Object.values(paymentLineFeeByKey).reduce((sum, fee) => sum + fee, 0),
      ),
    [paymentLineFeeByKey],
  );

  const paymentsTotalNum = useMemo(
    () =>
      round2(
        paymentLines.reduce((sum, line) => {
          const amountNum = parseAmountInput(line.amount) ?? 0;
          if (amountNum <= 0) return sum;
          return sum + amountNum;
        }, 0),
      ),
    [paymentLines],
  );

  const paymentCurrenciesInUse = useMemo(() => {
    const set = new Set<string>();
    for (const line of paymentLines) {
      const amountNum = parseAmountInput(line.amount) ?? 0;
      if (amountNum <= 0) continue;
      set.add(normalizeCurrencyCodeLoose(line.payment_currency));
    }
    return Array.from(set);
  }, [paymentLines]);
  const selectedPaymentCurrencies = useMemo(() => {
    const set = new Set<string>();
    for (const line of paymentLines) {
      const code = normalizeCurrencyCodeLoose(line.payment_currency);
      if (code) set.add(code);
    }
    return Array.from(set);
  }, [paymentLines]);

  const hasMixedPaymentCurrencies = paymentCurrenciesInUse.length > 1;
  const effectivePaymentCurrency =
    paymentCurrenciesInUse[0] ||
    normalizeCurrencyCodeLoose(lockedSvcCurrency || currencyOptions[0] || "ARS");
  const conversionPaymentCurrencies =
    paymentCurrenciesInUse.length > 0
      ? paymentCurrenciesInUse
      : selectedPaymentCurrencies;
  const conversionPaymentCurrency =
    conversionPaymentCurrencies[0] || effectivePaymentCurrency;
  const creditAmountNum = useMemo(
    () =>
      round2(
        paymentLines.reduce((sum, line) => {
          const amountNum = parseAmountInput(line.amount) ?? 0;
          if (line.payment_method !== CREDIT_METHOD || amountNum <= 0) {
            return sum;
          }
          return sum + amountNum;
        }, 0),
      ),
    [paymentLines],
  );
  const payingWithCredit = useMemo(
    () => isOperatorCategory(category) && creditAmountNum > 0,
    [category, creditAmountNum, isOperatorCategory],
  );

  useEffect(() => {
    setCurrency(effectivePaymentCurrency);
  }, [effectivePaymentCurrency]);

  const addPaymentLine = useCallback(() => {
    setPaymentLines((prev) => [
      ...prev,
      {
        key: uid(),
        amount: "",
        payment_method: "",
        account: "",
        payment_currency: effectivePaymentCurrency,
        fee_mode: "NONE",
        fee_value: "",
        fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
      },
    ]);
  }, [effectivePaymentCurrency]);

  const removePaymentLine = useCallback((key: string) => {
    setPaymentLines((prev) =>
      prev.length <= 1 ? prev : prev.filter((line) => line.key !== key),
    );
  }, []);

  const setPaymentLineAmount = useCallback((key: string, value: string) => {
    setPaymentLines((prev) =>
      prev.map((line) => (line.key === key ? { ...line, amount: value } : line)),
    );
  }, []);

  const setPaymentLineMethod = useCallback(
    (key: string, method: string) => {
      setPaymentLines((prev) =>
        prev.map((line) => {
          if (line.key !== key) return line;
          const requiresAccount = !!requiresAccountMap.get(norm(method));
          return {
            ...line,
            payment_method: method,
            account:
              method === CREDIT_METHOD || !requiresAccount ? "" : line.account,
          };
        }),
      );
    },
    [requiresAccountMap],
  );

  const setPaymentLineAccount = useCallback((key: string, accountName: string) => {
    setPaymentLines((prev) =>
      prev.map((line) =>
        line.key === key ? { ...line, account: accountName } : line,
      ),
    );
  }, []);

  const setPaymentLineCurrency = useCallback((key: string, value: string) => {
    const nextCurrency = normalizeCurrencyCodeLoose(value);
    setPaymentLines((prev) =>
      prev.map((line) => {
        return line.key === key
          ? {
              ...line,
              payment_currency: nextCurrency,
              amount: line.amount ? formatMoneyInput(line.amount, nextCurrency) : "",
              fee_value:
                line.fee_mode === "FIXED" && line.fee_value
                  ? formatMoneyInput(line.fee_value, nextCurrency)
                  : line.fee_value,
            }
          : line;
      }),
    );
    setCurrency(nextCurrency);
  }, []);

  const setPaymentLineFeeMode = useCallback(
    (key: string, mode: PaymentLineDraft["fee_mode"]) => {
      setPaymentLines((prev) =>
        prev.map((line) => {
          if (line.key !== key) return line;
          return {
            ...line,
            fee_mode: mode,
            fee_value:
              mode === "NONE"
                ? ""
                : mode === "FIXED"
                  ? formatMoneyInput(
                      line.fee_value,
                      line.payment_currency || effectivePaymentCurrency,
                    )
                  : line.fee_value,
            fee_label:
              line.fee_label || DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
          };
        }),
      );
    },
    [effectivePaymentCurrency],
  );

  const setPaymentLineFeeValue = useCallback((key: string, value: string) => {
    setPaymentLines((prev) =>
      prev.map((line) =>
        line.key === key ? { ...line, fee_value: value } : line,
      ),
    );
  }, []);

  const setPaymentLineFeeLabel = useCallback((key: string, value: string) => {
    setPaymentLines((prev) =>
      prev.map((line) =>
        line.key === key
          ? { ...line, fee_label: normalizeReceiptAdjustmentLabel(value) }
          : line,
      ),
    );
  }, []);

  // Reacciones a selección de servicios
  useEffect(() => {
    // Existing payments keep the saved or manually selected operator.
    if (!isEditing) {
      if (operatorIdFromSelection != null) {
        setOperatorId(operatorIdFromSelection);
      } else if (selectedServices.length === 0) {
        setOperatorId("");
      }
    }

    if (selectedServices.length > 0 && allSameCurrency) {
      setPaymentLines((prev) => {
        const hasAnyAmount = prev.some((line) => {
          const amountNum = parseAmountInput(line.amount) ?? 0;
          return amountNum > 0;
        });
        if (hasAnyAmount || !Number.isFinite(suggestedAmount) || suggestedAmount <= 0) {
          return prev;
        }
        if (!prev.length) {
          const suggestedCurrency = normalizeCurrencyCodeLoose(
            lockedSvcCurrency || currencyOptions[0] || "ARS",
          );
          return [
            {
              key: uid(),
              amount: formatMoneyInput(String(suggestedAmount), suggestedCurrency),
              payment_method: "",
              account: "",
              payment_currency: suggestedCurrency,
              fee_mode: "NONE",
              fee_value: "",
              fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
            },
          ];
        }
        return prev.map((line, idx) =>
          idx === 0
            ? {
                ...line,
                payment_currency: normalizeCurrencyCodeLoose(
                  line.payment_currency ||
                    lockedSvcCurrency ||
                    currencyOptions[0] ||
                    "ARS",
                ),
                amount: formatMoneyInput(
                  String(suggestedAmount),
                  line.payment_currency ||
                    lockedSvcCurrency ||
                    currencyOptions[0] ||
                    "ARS",
                ),
              }
            : line,
        );
      });
    }

    if (!isEditing) {
      if (selectedServices.length > 0) {
        const ids = selectedServices
          .map((s) => `Nº ${formatAgencyNumber(s.agency_service_id)}`)
          .join(", ");
        const opName =
          operators.find((o) => o.id_operator === operatorIdFromSelection)
            ?.name || "Operador";
        setDescription(
          `Pago a operador ${opName} | Grupal Nº ${formatAgencyNumber(
            contextAgencyId,
          )} | Servicios ${ids}`,
        );
      } else {
        setDescription("");
      }
    }
  }, [
    selectedServices,
    operatorIdFromSelection,
    lockedSvcCurrency,
    suggestedAmount,
    operators,
    contextAgencyId,
    contextId,
    currencyOptions,
    allSameCurrency,
    isEditing,
  ]);

  const showConversionSection = useMemo(() => {
    if (action !== "create") return false;
    if (conversionPaymentCurrencies.length !== 1) {
      return false;
    }
    if (selectedCurrencies.length === 0) return false;
    return selectedCurrencies.some((c) => c !== conversionPaymentCurrency);
  }, [
    action,
    conversionPaymentCurrencies.length,
    conversionPaymentCurrency,
    selectedCurrencies,
  ]);
  useEffect(() => {
    if (!showConversionSection) {
      setConversionEnabled(false);
      setBaseAmount("");
      setBaseCurrency("");
      setCounterAmount("");
      setCounterCurrency("");
      return;
    }
    const selectedBaseCurrency = selectedCurrencies[0] || "";
    setBaseCurrency((v) => v || selectedBaseCurrency);
    setBaseAmount((v) => {
      const seed = v || (suggestedAmount > 0 ? String(suggestedAmount) : "");
      if (!seed) return "";
      return formatMoneyInput(
        seed,
        selectedBaseCurrency || conversionPaymentCurrency,
      );
    });
    setCounterCurrency(conversionPaymentCurrency || "");
    setCounterAmount((v) =>
      v
        ? formatMoneyInput(v, conversionPaymentCurrency || "")
        : paymentsTotalNum > 0
          ? formatMoneyInput(String(paymentsTotalNum), conversionPaymentCurrency)
          : "",
    );
  }, [
    conversionPaymentCurrency,
    paymentsTotalNum,
    selectedCurrencies,
    showConversionSection,
    suggestedAmount,
  ]);

  const toggleService = (svc: Service) => {
    const isSelected = selectedIds.includes(svc.id_service);
    if (isSelected) {
      setSelectedIds((prev) => prev.filter((id) => id !== svc.id_service));
      return;
    }
    if (selectedServices.length > 0) {
      const baseOp = toPositiveInt(
        (selectedServices[0] as unknown as { id_operator?: unknown }).id_operator,
      );
      const nextOp = toPositiveInt(
        (svc as unknown as { id_operator?: unknown }).id_operator,
      );
      if (baseOp && nextOp && baseOp !== nextOp) {
        toast.error(
          "No podés mezclar servicios de operadores distintos en un mismo pago.",
        );
        return;
      }
    }
    setSelectedIds((prev) => [...prev, svc.id_service]);
  };

  const previewAmount = useMemo(() => {
    const n = paymentsTotalNum;
    if (n <= 0) return "";
    try {
      return new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: effectivePaymentCurrency || "ARS",
        minimumFractionDigits: 2,
      }).format(n);
    } catch {
      return `${n.toFixed(2)} ${effectivePaymentCurrency || ""}`;
    }
  }, [effectivePaymentCurrency, paymentsTotalNum]);

  const previewBase = useMemo(() => {
    const n = parseAmountInput(baseAmount) ?? 0;
    if (!showConversionSection || !conversionEnabled || n <= 0 || !baseCurrency)
      return "";
    try {
      return new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: baseCurrency,
      }).format(n);
    } catch {
      return `${n.toFixed(2)} ${baseCurrency}`;
    }
  }, [showConversionSection, conversionEnabled, baseAmount, baseCurrency]);

  const previewCounter = useMemo(() => {
    const n = parseAmountInput(counterAmount) ?? 0;
    if (!showConversionSection || !conversionEnabled || n <= 0 || !counterCurrency)
      return "";
    try {
      return new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: counterCurrency,
      }).format(n);
    } catch {
      return `${n.toFixed(2)} ${counterCurrency}`;
    }
  }, [showConversionSection, conversionEnabled, counterAmount, counterCurrency]);

  const editorPaymentCurrency =
    action === "attach" ? selectedPayment?.currency || "" : currency;
  const editorPaymentFeeAmount =
    action === "attach"
      ? Number(selectedPayment?.payment_fee_amount || 0)
      : paymentsFeeTotalNum;
  const editorPaymentAmount =
    action === "attach"
      ? getOperatorPaymentAllocatableAmount(
          Number(selectedPayment?.amount || 0),
          editorPaymentFeeAmount,
        )
      : getOperatorPaymentAllocatableAmount(
          Number(paymentsTotalNum || 0),
          editorPaymentFeeAmount,
        );

  /* ========= Detección de moneda de cuenta ========= */
  const guessAccountCurrency = useCallback(
    (accName: string | undefined | null): string | null => {
      if (!accName) return null;
      const upper = accName.toUpperCase();
      // señaladores comunes
      const synonyms: Record<string, string[]> = {
        USD: ["USD", "U$D", "DOLARES", "DÓLARES", "US DOLLAR", "U SD"],
        ARS: ["ARS", "PESOS", "$ "],
        EUR: ["EUR", "€", "EUROS"],
        BRL: ["BRL", "REALES"],
        UYU: ["UYU"],
        CLP: ["CLP"],
        PYG: ["PYG"],
      };
      // 1) si el account tiene campo currency/iso
      const byObject =
        accounts.find((a) => (a.display_name || a.name) === accName)
          ?.currency ||
        accounts.find((a) => (a.display_name || a.name) === accName)
          ?.currency_code ||
        accounts.find((a) => (a.display_name || a.name) === accName)?.iso ||
        null;
      if (byObject && typeof byObject === "string")
        return byObject.trim().toUpperCase();

      // 2) si matchea con alguna ISO de picks
      for (const code of currencyOptions) {
        if (upper.includes(code.toUpperCase())) return code.toUpperCase();
      }
      // 3) sinonimia simple
      for (const [code, keys] of Object.entries(synonyms)) {
        if (keys.some((k) => upper.includes(k))) return code;
      }
      return null;
    },
    [accounts, currencyOptions],
  );

  /* ========= Verificación explícita de cuenta de CRÉDITO del Operador ========= */
  const checkCreditAccount = useCallback(
    async (opId: number, cur: string) => {
      if (!token || !opId || !cur) return "missing" as const;

      const C = cur.toUpperCase();
      try {
        // Tu API es singular: /api/credit/account
        const url = `/api/credit/account?operator_id=${encodeURIComponent(
          String(opId),
        )}&currency=${encodeURIComponent(C)}`;

        const res = await authFetch(url, { cache: "no-store" }, token);
        if (!res.ok) {
          // 4xx → consideramos "missing", 5xx → "error"
          return res.status >= 500 ? ("error" as const) : ("missing" as const);
        }
        const data = await safeJson<unknown>(res);
        const items = extractCreditAccounts(data);
        return items.length > 0 ? ("exists" as const) : ("missing" as const);
      } catch {
        return "error" as const;
      }
    },
    [token],
  );

  useEffect(() => {
    if (!payingWithCredit) {
      setCreditAccStatus("idle");
      setCreditAccMsg("");
      return;
    }
    if (!selectedOperatorId || !currency) return;
    let alive = true;
    setCreditAccStatus("checking");
    checkCreditAccount(selectedOperatorId, currency)
      .then((s) => {
        if (alive) setCreditAccStatus(s as CreditAccStatus);
      })
      .catch(() => {
        if (alive) {
          setCreditAccStatus("error");
          setCreditAccMsg("No se pudo verificar la cuenta.");
        }
      });
    return () => {
      alive = false;
    };
  }, [payingWithCredit, selectedOperatorId, currency, checkCreditAccount]);

  /* ========= Validaciones ========= */
  const validateConversion = (): { ok: boolean; msg?: string } => {
    if (!showConversionSection || !conversionEnabled)
      return { ok: true };
    const bAmt = parseAmountInput(baseAmount) ?? 0;
    const cAmt = parseAmountInput(counterAmount) ?? 0;
    if (bAmt <= 0)
      return { ok: false, msg: "Ingresá un monto válido en moneda del servicio." };
    if (!baseCurrency)
      return { ok: false, msg: "Elegí la moneda del servicio." };
    if (cAmt <= 0)
      return { ok: false, msg: "Ingresá un monto pagado válido." };
    if (!counterCurrency)
      return { ok: false, msg: "Elegí la moneda pagada." };
    return { ok: true };
  };

  const assertSameOperator = (): boolean => {
    if (selectedServices.length === 0) return true;
    const selectedOperator = selectedOperatorId;
    if (
      operatorIdFromSelection != null &&
      selectedOperator != null &&
      selectedOperator !== operatorIdFromSelection
    ) {
      toast.error(
        "El operador elegido no coincide con los servicios seleccionados.",
      );
      return false;
    }
    return true;
  };

  const assertAccountMatchesCurrency = (): boolean => {
    for (const line of paymentLines) {
      if (!line.payment_method || !line.account) continue;
      const requiresAccountLine = !!requiresAccountMap.get(norm(line.payment_method));
      if (!requiresAccountLine) continue;
      const accCur = guessAccountCurrency(line.account);
      if (!accCur) {
        toast.warn(
          "No pude detectar la moneda de una cuenta. Revisá que coincida con la moneda del pago.",
        );
        continue;
      }
      const payCur = normalizeCurrencyCodeLoose(line.payment_currency);
      if (payCur && accCur !== payCur.toUpperCase()) {
        toast.error(
          `La cuenta "${line.account}" es ${accCur} y el pago está en ${payCur}. Deben coincidir.`,
        );
        return false;
      }
    }
    return true;
  };

  // Crear cuenta de CRÉDITO (acción explícita)
  const handleCreateCreditAccount = useCallback(async () => {
    if (!token || !selectedOperatorId || !currency) return;

    setCreditAccStatus("creating");
    setCreditAccMsg("");

    try {
      const C = currency.toUpperCase();

      // Tu API de creación es singular: /api/credit/account (POST)
      const payload = {
        operator_id: selectedOperatorId,
        currency: C,
        enabled: true,
      };

      const res = await authFetch(
        `/api/credit/account`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        token,
      );

      if (!res.ok) {
        const err = await safeJson<ApiError>(res);
        const msg = getApiErrorMessage(
          err,
          `No se pudo crear la cuenta en ${C}.`,
        );
        throw new Error(msg);
      }

      // Revalidar inmediatamente
      const status = await checkCreditAccount(selectedOperatorId, C);
      if (status === "exists") {
        setCreditAccStatus("exists");
        toast.success(`Cuenta de crédito en ${C} creada.`);
      } else if (status === "missing") {
        setCreditAccStatus("missing");
        toast.warn(
          `La API confirmó la creación, pero no la encontramos aún en ${C}. Probá nuevamente.`,
        );
      } else {
        setCreditAccStatus("error");
        setCreditAccMsg("La verificación posterior a la creación falló.");
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Error al crear la cuenta.";
      setCreditAccStatus("error");
      setCreditAccMsg(msg);
      toast.error(msg);
    }
  }, [token, selectedOperatorId, currency, checkCreditAccount]);

  // Crear cuenta para excedente (sin afectar estado UI de crédito)
  const createCreditAccountForExcess = useCallback(
    async (opId: number, cur: string): Promise<boolean> => {
      if (!token || !opId || !cur) return false;
      try {
        const payload = {
          operator_id: Number(opId),
          currency: cur.toUpperCase(),
          enabled: true,
        };
        const res = await authFetch(
          `/api/credit/account`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
          token,
        );
        if (!res.ok) {
          const err = await safeJson<ApiError>(res);
          const msg = getApiErrorMessage(err, "No se pudo crear la cuenta.");
          toast.error(msg);
          return false;
        }
        const status = await checkCreditAccount(opId, cur);
        if (status === "exists") {
          toast.success(`Cuenta de crédito en ${cur} creada.`);
          return true;
        }
        toast.warn(
          `La cuenta fue creada, pero no la detectamos aún en ${cur}.`,
        );
        return false;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Error al crear la cuenta.";
        toast.error(msg);
        return false;
      }
    },
    [token, checkCreditAccount],
  );

  const precheckExcessCreditAccount = useCallback(
    async (opId: number | null, cur: string | null): Promise<boolean> => {
      if (!opId || !cur) return true;
      const status = await checkCreditAccount(opId, cur);
      if (status === "exists") return true;

      if (excessMissingAccountAction === "block") {
        toast.error(
          "No hay cuenta corriente del operador en la moneda del pago. Creala o elegí otra opción.",
        );
        return false;
      }

      if (excessMissingAccountAction === "create") {
        const ok = await createCreditAccountForExcess(opId, cur);
        return ok;
      }

      toast.warn(
        "No hay cuenta corriente del operador en la moneda del pago. El excedente se guardará como saldo a favor.",
      );
      return true;
    },
    [checkCreditAccount, excessMissingAccountAction, createCreditAccountForExcess],
  );

  const getFilteredAccountsForCurrency = useCallback(
    (currencyCode: string) => {
      const cur = normalizeCurrencyCodeLoose(currencyCode);
      if (!cur) return accounts;
      return accounts.filter((a) => {
        const objCur =
          (a.currency || a.currency_code || a.iso || "")
            ?.toString()
            .toUpperCase() ||
          guessAccountCurrency(a.display_name || a.name) ||
          "";
        return objCur === cur;
      });
    },
    [accounts, guessAccountCurrency],
  );

  /* ========= Submit ========= */
  const excessPolicy = isHistorical && !reconcileExcess ? {} : {
    excess_action: excessAction,
    excess_missing_account_action: excessMissingAccountAction,
    ...(reconcileExcess && { reconcile_excess: true }),
  };

  function notifyPendingExcess(result: { excess?: GroupPaymentExcess | null } | null) {
    if (result?.excess?.status === "pending") {
      toast.info("El excedente quedó pendiente de acreditar en Cuentas Corrientes.");
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || loading) return;

    const confirmFullExcess = () => window.confirm(
      groupId
        ? "Hay servicios seleccionados sin importe asignado. Todo el importe imputable quedará sin asignar. ¿Querés continuar?"
        : "Hay servicios seleccionados pero sin monto asignado. El pago quedará completo como saldo a favor. ¿Querés continuar?",
    );

    if (action === "attach") {
      if (!selectedPayment || loadingSelectedPaymentDetail) {
        toast.error("Elegí un pago existente.");
        return;
      }
      if (selectedServices.length === 0) {
        toast.error("Seleccioná al menos un servicio de la grupal.");
        return;
      }

      if (
        toPositiveInt(selectedPayment.operator_id) &&
        operatorIdFromSelection != null &&
        toPositiveInt(selectedPayment.operator_id) !== operatorIdFromSelection
      ) {
        toast.error(
          "El operador del pago no coincide con los servicios seleccionados.",
        );
        return;
      }

      if (allocationSummary.overAssigned) {
        toast.error("El total asignado supera el monto del pago.");
        return;
      }
      if (
        shouldConfirmFullExcessWithServices({
          hasServices: selectedServices.length > 0,
          paymentAmount: editorPaymentAmount,
          assignedTotal: allocationSummary.assignedTotal,
          excess: allocationSummary.excess,
          tolerance: EXCESS_TOLERANCE,
        }) &&
        !confirmFullExcess()
      ) {
        return;
      }

      if (
        !groupId &&
        excessAction === "credit_entry" &&
        allocationSummary.excess > EXCESS_TOLERANCE
      ) {
        const opId =
          toPositiveInt(selectedPayment?.operator_id) ??
          operatorIdFromSelection ??
          selectedOperatorId;
        const cur =
          editorPaymentCurrency?.toUpperCase() || currency?.toUpperCase() || "";
        const ok = await precheckExcessCreditAccount(opId, cur || null);
        if (!ok) return;
      }

      setLoading(true);
      try {
        const endpoint = groupId
          ? `/api/groups/${encodeURIComponent(groupId)}/finance/operator-payments/${selectedPayment.id_investment}`
          : `/api/investments/${selectedPayment.id_investment}`;
        const res = await authFetch(
          endpoint,
          {
            method: "PUT",
            body: JSON.stringify({
              allocations: allocationSummary.allocations,
              ...excessPolicy,
            }),
          },
          token,
        );
        if (!res.ok) {
          const err = await safeJson<ApiError>(res);
          const msg = getApiErrorMessage(
            err,
            "No se pudo asociar el pago al operador.",
          );
          throw new Error(msg);
        }

        toast.success("Pago asociado correctamente.");
        notifyPendingExcess(await safeJson<{ excess?: GroupPaymentExcess }>(res));
        onCreated?.();
        setSelectedIds([]);
        setPaymentQuery("");
        setPaymentOptions([]);
        setSelectedPayment(null);
        setAllocationSummary({
          allocations: [],
          assignedTotal: 0,
          missingAmountCount: 0,
          missingFxCount: 0,
          overAssigned: false,
          excess: 0,
        });
        setExcessAction("carry");
        setExcessMissingAccountAction("carry");
        setAllocationResetKey((k) => k + 1);
        setVisible(false);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Error al asociar el pago.";
        toast.error(msg);
      } finally {
        setLoading(false);
      }
      return;
    }

    if (selectedServices.length === 0) {
      toast.error("Seleccioná al menos un servicio de la grupal.");
      return;
    }
    if (!selectedOperatorId) {
      toast.error("Seleccioná un operador.");
      return;
    }
    if (!category || !isOperatorCategory(category)) {
      toast.error("Elegí una categoría válida para Operador.");
      return;
    }
    if (!assertSameOperator()) return;

    const filledLines = paymentLines.filter((line) => {
      const amountNum = parseAmountInput(line.amount) ?? 0;
      const feeValueNum = parseAmountInput(line.fee_value) ?? 0;
      return (
        amountNum > 0 ||
        !!line.payment_method.trim() ||
        !!line.account.trim() ||
        line.fee_mode !== "NONE" ||
        feeValueNum > 0
      );
    });
    if (filledLines.length === 0) {
      toast.error("Cargá al menos una línea de pago.");
      return;
    }

    const normalizedPaymentsPayload: Array<{
      amount: number;
      payment_method: string;
      account?: string;
      payment_currency: string;
      fee_label?: string;
      fee_mode?: "FIXED" | "PERCENT";
      fee_value?: number;
      fee_amount?: number;
    }> = [];
    for (let idx = 0; idx < filledLines.length; idx++) {
      const line = filledLines[idx];
      const lineNo = idx + 1;
      const lineAmount = parseAmountInput(line.amount) ?? 0;
      if (lineAmount <= 0) {
        toast.error(`Línea ${lineNo}: el importe debe ser positivo.`);
        return;
      }
      if (!line.payment_method.trim()) {
        toast.error(`Línea ${lineNo}: seleccioná método de pago.`);
        return;
      }
      const lineCurrency = normalizeCurrencyCodeLoose(line.payment_currency);
      if (!lineCurrency) {
        toast.error(`Línea ${lineNo}: seleccioná moneda.`);
        return;
      }
      const requiresAccountLine = !!requiresAccountMap.get(
        norm(line.payment_method),
      );
      const lineAccount = line.account.trim();
      if (requiresAccountLine && !lineAccount) {
        toast.error(`Línea ${lineNo}: seleccioná cuenta.`);
        return;
      }
      if (line.fee_mode !== "NONE") {
        const feeValueNum = parseAmountInput(line.fee_value) ?? 0;
        if (feeValueNum < 0) {
          toast.error(`Línea ${lineNo}: ajuste del cobro inválido.`);
          return;
        }
        if (line.fee_mode === "PERCENT" && feeValueNum > 1000) {
          toast.error(`Línea ${lineNo}: porcentaje de ajuste inválido.`);
          return;
        }
      }
      const lineFee = calcPaymentLineFee(line);
      normalizedPaymentsPayload.push({
        amount: round2(lineAmount),
        payment_method: line.payment_method.trim(),
        account: lineAccount || undefined,
        payment_currency: lineCurrency,
        fee_label: normalizeReceiptAdjustmentLabel(
          line.fee_label || DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
        ),
        fee_mode:
          line.fee_mode === "FIXED" || line.fee_mode === "PERCENT"
            ? line.fee_mode
            : undefined,
        fee_value:
          line.fee_mode === "FIXED" || line.fee_mode === "PERCENT"
            ? Math.max(0, parseAmountInput(line.fee_value) ?? 0)
            : undefined,
        fee_amount: lineFee > 0 ? lineFee : undefined,
      });
    }
    const paymentCurrencySet = Array.from(
      new Set(normalizedPaymentsPayload.map((line) => line.payment_currency)),
    );
    if (paymentCurrencySet.length > 1) {
      toast.error("Todas las líneas de pago deben tener la misma moneda.");
      return;
    }
    const paymentCurrency = paymentCurrencySet[0] || currency || "ARS";
    const amountNum = round2(
      normalizedPaymentsPayload.reduce((sum, line) => sum + line.amount, 0),
    );
    const allocatableAmountNum = getOperatorPaymentAllocatableAmount(
      amountNum,
      paymentsFeeTotalNum,
    );
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      toast.error("El total de pagos debe ser mayor a cero.");
      return;
    }

    if (allocationSummary.overAssigned) {
      toast.error("El total asignado supera el monto del pago.");
      return;
    }
    if (
      shouldConfirmFullExcessWithServices({
        hasServices: selectedServices.length > 0,
        paymentAmount: allocatableAmountNum,
        assignedTotal: allocationSummary.assignedTotal,
        excess: allocationSummary.excess,
        tolerance: EXCESS_TOLERANCE,
      }) &&
      !confirmFullExcess()
    ) {
      return;
    }
    const conv = validateConversion();
    if (!conv.ok) {
      toast.error(conv.msg || "Revisá los datos de Valor/Contravalor");
      return;
    }

    if (!assertAccountMatchesCurrency()) return;

    if (
      !groupId &&
      !payingWithCredit &&
      excessAction === "credit_entry" &&
      allocationSummary.excess > EXCESS_TOLERANCE
    ) {
      const opId =
        selectedOperatorId ?? operatorIdFromSelection ?? null;
      const cur = paymentCurrency.toUpperCase();
      const ok = await precheckExcessCreditAccount(opId, cur || null);
      if (!ok) return;
    }

    setLoading(true);

    // Bloqueo explícito: si se usa crédito operador, debe existir la cuenta en la misma moneda
    if (payingWithCredit) {
      switch (creditAccStatus) {
        case "checking":
        case "creating":
          toast.info("Esperá a que validemos/creemos la cuenta de crédito.");
          setLoading(false);
          return;
        case "exists":
          // OK, continuamos
          break;
        default: // "idle" | "missing" | "error"
          toast.error(
            `Necesitás una cuenta de crédito del Operador en ${paymentCurrency} para registrar este pago.`,
          );
          setLoading(false);
          return;
      }
    }

    try {
      const ids = selectedServices
        .map((s) => formatAgencyNumber(s.agency_service_id))
        .join(", ");
      const desc =
        description.trim() ||
        `Pago a operador | Grupal Nº ${formatAgencyNumber(contextAgencyId)} | Servicios ${ids}`;

      const payload: Record<string, unknown> = {
        category,
        description: desc,
        amount: amountNum,
        currency: paymentCurrency.toUpperCase(),
        operator_id: selectedOperatorId,
        paid_at: paidAt || undefined,
        allocations: allocationSummary.allocations,
        ...excessPolicy,
        payment_method: normalizedPaymentsPayload[0]?.payment_method,
        account: normalizedPaymentsPayload[0]?.account,
        payment_fee_amount: paymentsFeeTotalNum > 0 ? paymentsFeeTotalNum : undefined,
        payments: normalizedPaymentsPayload,
      };
      if (groupPassengerId && groupPassengerId > 0) {
        payload.passengerId = Number(groupPassengerId);
      }
      if (groupDepartureId && groupDepartureId > 0) {
        payload.departureId = Number(groupDepartureId);
      }
      if (!groupId) {
        if (contextId) payload.booking_id = contextId;
      }

      if (showConversionSection && conversionEnabled) {
        const bAmt = parseAmountInput(baseAmount) ?? 0;
        const cAmt = parseAmountInput(counterAmount) ?? 0;
        payload.base_amount = bAmt > 0 ? bAmt : undefined;
        payload.base_currency = baseCurrency
          ? baseCurrency.toUpperCase()
          : undefined;
        payload.counter_amount = cAmt > 0 ? cAmt : undefined;
        payload.counter_currency = counterCurrency
          ? counterCurrency.toUpperCase()
          : undefined;
      }

      const endpoint =
        groupId && isEditing && editingPaymentId
          ? `/api/groups/${encodeURIComponent(groupId)}/finance/operator-payments/${editingPaymentId}`
          : groupId
            ? `/api/groups/${encodeURIComponent(groupId)}/finance/operator-payments`
            : "/api/investments";
      const method =
        groupId && isEditing && editingPaymentId ? "PATCH" : "POST";
      const requestScope = groupId && method === "POST" ? `group-operator-payment:${groupId}` : null;
      if (requestScope) {
        payload.request_key = getOrCreateOperationRequestKey(requestScope, JSON.stringify(payload));
      }
      const res = await authFetch(
        endpoint,
        { method, body: JSON.stringify(payload) },
        token,
      );

      if (!res.ok) {
        const err = await safeJson<ApiError>(res);
        const msg = getApiErrorMessage(
          err,
          "No se pudo crear el pago al operador.",
        );
        throw new Error(msg);
      }

      if (requestScope) storeInvoiceRequestKey(`operation:${requestScope}`, null);
      const result = await safeJson<{ excess?: GroupPaymentExcess }>(res);
      toast.success(
        isEditing
          ? "Pago al operador actualizado."
          : groupId
          ? "Pago al operador cargado en la financiera de la grupal."
          : "Pago al operador cargado en Inversiones.",
      );
      notifyPendingExcess(result);

      onCreated?.();

      // Reset corto
      setSelectedIds([]);
      setOperatorId("");
      setPaidAt("");
      setDescription("");
      setPaymentLines([
        {
          key: uid(),
          amount: "",
          payment_method: "",
          account: "",
          payment_currency: normalizeCurrencyCodeLoose(
            lockedSvcCurrency || currencyOptions[0] || "ARS",
          ),
          fee_mode: "NONE",
          fee_value: "",
          fee_label: DEFAULT_RECEIPT_ADJUSTMENT_LABEL,
        },
      ]);
      setBaseAmount("");
      setBaseCurrency("");
      setCounterAmount("");
      setCounterCurrency("");
      setConversionEnabled(false);
      setAllocationSummary({
        allocations: [],
        assignedTotal: 0,
        missingAmountCount: 0,
        missingFxCount: 0,
        overAssigned: false,
        excess: 0,
      });
      setExcessAction("carry");
      setExcessMissingAccountAction("carry");
      setAllocationResetKey((k) => k + 1);
      setVisible(false);
      if (isEditing) {
        onCancelEdit?.();
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Error al cargar el pago.";
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  /* ========= UI helpers ========= */
  const showHeaderPills = () => {
    const pills: React.ReactNode[] = [];

    pills.push(
      <span key="cat" className={`${pillBase} ${pillNeutral}`}>
        {category || "Categoría"}
      </span>,
    );

    if (selectedOperatorId) {
      pills.push(
        <span key="op" className={`${pillBase} ${pillNeutral}`}>
          Operador Nº {formatAgencyNumber(getOperatorDisplayId(selectedOperatorId))}
        </span>,
      );
    }

    if (selectedServices.length > 0) {
      pills.push(
        <span key="svc" className={`${pillBase} ${pillOk}`}>
          Svcs: {selectedServices.length}
        </span>,
      );
    }

    if (lockedSvcCurrency || currency) {
      const cur = lockedSvcCurrency || currency;
      pills.push(
        <span
          key="cur"
          className={`${pillBase} ${lockedSvcCurrency ? pillOk : pillNeutral}`}
          title={
            lockedSvcCurrency
              ? "Moneda sugerida por servicios"
              : "Moneda del pago"
          }
        >
          {cur}
          {lockedSvcCurrency ? " (srv)" : ""}
        </span>,
      );
    }

    if (payingWithCredit) {
      pills.push(
        <span key="cred" className={`${pillBase} ${pillOk}`}>
          Crédito operador
        </span>,
      );
    }

    return pills;
  };

  /* ========= Render ========= */
  return (
    <motion.div
      layout
      initial={{ maxHeight: 96, opacity: 1 }}
      animate={{
        maxHeight: visible ? 2000 : 96,
        opacity: 1,
        transition: { duration: 0.35, ease: "easeInOut" },
      }}
      className="mb-8 overflow-auto rounded-3xl border border-sky-300/80 bg-white text-slate-900 shadow-sm shadow-slate-900/10 backdrop-blur-sm dark:border-sky-600/30 dark:bg-sky-950/10 dark:text-slate-100"
    >
      {/* HEADER */}
      <div
        className={`sticky top-0 z-10 ${visible ? "rounded-t-3xl border-b" : ""} border-sky-300/70 bg-white px-5 py-4 backdrop-blur-sm dark:border-sky-600/30 dark:bg-sky-950/10 md:px-6`}
      >
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="flex w-full items-center justify-between text-left"
          aria-expanded={visible}
          aria-controls="operator-payment-form-body"
        >
          <div className="flex items-center gap-3.5">
            <div className="grid size-9 place-items-center rounded-full border border-sky-300/70 bg-sky-100/80 text-sky-900 shadow-sm shadow-sky-100/70 dark:border-sky-700 dark:bg-sky-900/30 dark:text-sky-100">
              {visible ? (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="size-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.6}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M5 12h14"
                  />
                </svg>
              ) : (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="size-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.6}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 4.5v15m7.5-7.5h-15"
                  />
                </svg>
              )}
            </div>
            <div>
              <p className="text-base font-semibold leading-tight md:text-lg">
                {visible
                  ? isEditing
                    ? "Editar pago a Operador"
                    : action === "attach"
                    ? "Asociar pago a Operador"
                    : "Pago a Operador"
                  : isEditing
                    ? "Editar pago a Operador"
                    : action === "attach"
                    ? "Asociar Pago a Operador"
                    : "Cargar Pago a Operador"}
              </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 md:text-xs">
                Grupal Nº {formatAgencyNumber(contextAgencyId)}
              </p>
            </div>
          </div>

          <div className="hidden items-center gap-2 md:flex">
            {showHeaderPills()}
          </div>
        </button>
      </div>

      {/* BODY */}
      <AnimatePresence initial={false}>
        {visible && (
          <motion.div
            key="body"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.form
              id="operator-payment-form-body"
              onSubmit={handleSubmit}
              className="space-y-8 px-5 pb-8 pt-6 md:space-y-9 md:px-6"
            >
              <div className="flex flex-wrap items-center gap-2.5">
                {(
                  isEditing
                    ? [{ key: "create", label: "Editar pago" }]
                    : [
                        { key: "create", label: "Crear pago" },
                        { key: "attach", label: "Asociar pago existente" },
                      ]
                ).map((opt) => {
                  const active = action === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setAction(opt.key as "create" | "attach")}
                      className={`rounded-full px-4 py-2 text-[11px] font-semibold transition-colors md:text-xs ${
                        active
                          ? "border border-sky-300/80 bg-sky-100/85 text-sky-900 shadow-sm shadow-sky-100/60 dark:border-sky-700 dark:bg-sky-900/25 dark:text-sky-100"
                          : "border border-slate-300/70 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:bg-sky-950/10 dark:text-slate-300 dark:hover:bg-slate-800/70"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p className="max-w-3xl text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 md:text-xs">
                {isEditing
                  ? "Actualizá los datos del pago y guardá los cambios."
                  : action === "attach"
                  ? "Elegí un pago ya creado y vinculalo a servicios de esta grupal."
                  : "Creá un pago nuevo vinculado a servicios de esta grupal."}
              </p>

              {/* SERVICIOS */}
              <Section
                title="Servicios a pagar"
                desc="Seleccioná los servicios del pago (mismo operador)."
              >
                <div className="md:col-span-2">
                  {servicesFromContext.length === 0 ? (
                    <div className="rounded-2xl border border-sky-300/70 bg-white p-4 text-[13px] text-slate-700 dark:border-sky-600/30 dark:bg-sky-950/10 dark:text-slate-300 md:text-sm">
                      Esta grupal no tiene servicios cargados.
                    </div>
                  ) : (
                    <div className="max-h-72 space-y-3 overflow-auto pr-1">
                      {servicesFromContext.map((svc) => {
                        const checked = selectedIds.includes(svc.id_service);
                        const disabled =
                          selectedServices.length > 0 &&
                          (selectedServices[0].id_operator ?? 0) !==
                            (svc.id_operator ?? 0) &&
                          !checked;
                        const opName =
                          operators.find((o) => o.id_operator === svc.id_operator)
                            ?.name || "Operador";

                        return (
                          <label
                            key={svc.id_service}
                            className={`flex items-start gap-4 rounded-2xl border px-4 py-3 transition-colors ${
                              checked
                                ? "border-sky-300/80 bg-sky-100/70 shadow-sm shadow-sky-100/50 dark:border-sky-700 dark:bg-sky-900/25"
                                : "border-slate-300/80 bg-white hover:border-sky-300/70 hover:bg-white dark:border-slate-600 dark:bg-sky-950/10 dark:hover:border-sky-900/40 dark:hover:bg-slate-800/70"
                            } ${disabled ? "opacity-50" : ""}`}
                          >
                            <input
                              type="checkbox"
                              className="mt-1 size-4"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => toggleService(svc)}
                            />
                            <div className="flex-1">
                              <div className="text-[13px] font-medium leading-snug md:text-sm">
                                Nº {formatAgencyNumber(svc.agency_service_id)} ·{" "}
                                {svc.type}
                                {svc.destination ? ` · ${svc.destination}` : ""}
                              </div>
                              <div className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 md:text-xs">
                                Operador: <b>{opName}</b> • Moneda:{" "}
                                <b>{(svc.currency || "ARS").toUpperCase()}</b> •
                                Costo:{" "}
                                {formatMoney(
                                  svc.cost_price || 0,
                                  (svc.currency || "ARS").toUpperCase(),
                                )}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  <div className="mt-5 flex flex-wrap gap-2">
                    <span className={`${pillBase} ${pillNeutral}`}>
                      Seleccionados: {selectedServices.length}
                    </span>
                    <span
                      className={`${pillBase} ${selectedCurrencies.length ? pillOk : pillNeutral}`}
                    >
                      Monedas:{" "}
                      {selectedCurrencies.length ? selectedCurrencies.join(", ") : "—"}
                    </span>
                    {operatorIdFromSelection != null && (
                      <span className={`${pillBase} ${pillNeutral}`}>
                        Operador sugerido: Nº{" "}
                        {formatAgencyNumber(
                          getOperatorDisplayId(operatorIdFromSelection),
                        )}
                      </span>
                    )}
                  </div>
                </div>

              </Section>

              {action === "attach" && (
                <Section
                  title="Pago existente"
                  desc="Buscá el pago que querés asociar."
                >
                  <Field
                    id="payment_search"
                    label="Buscar pago"
                    hint="Por número, descripción u operador…"
                  >
                    <input
                      id="payment_search"
                      value={paymentQuery}
                      onChange={(e) => setPaymentQuery(e.target.value)}
                      placeholder="Escribí al menos 2 caracteres"
                      className={inputBase}
                      autoComplete="off"
                    />
                  </Field>

                  <div className="md:col-span-2">
                    {loadingPayments ? (
                      <div className="py-2">
                        <Spinner />
                      </div>
                    ) : paymentOptions.length > 0 ? (
                      <div className="max-h-60 overflow-auto rounded-2xl border border-sky-300/70 bg-white dark:border-sky-600/30 dark:bg-sky-950/10">
                        {paymentOptions.map((opt) => {
                          const active =
                            selectedPayment?.id_investment ===
                            opt.id_investment;
                          const displayId = formatAgencyNumber(
                            opt.agency_investment_id,
                          );
                          return (
                            <button
                              key={opt.id_investment}
                              type="button"
                              className={`w-full px-4 py-3 text-left transition-colors hover:bg-white dark:hover:bg-sky-900/20 ${
                                active
                                  ? "bg-sky-100/70 dark:bg-sky-900/30"
                                  : ""
                              }`}
                              onClick={() => {
                                setSelectedPayment(opt);
                                setSelectedIds([]);
                                setAttachInitialAllocations([]);
                              }}
                            >
                              <div className="text-[13px] font-medium leading-snug md:text-sm">
                                Nº {displayId} ·{" "}
                                {opt.operator_name || "Operador"} ·{" "}
                                {formatMoney(opt.amount, opt.currency)}
                              </div>
                              <div className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 md:text-xs">
                                {opt.description}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : paymentQuery && paymentQuery.length >= 2 ? (
                      <p className="text-[13px] text-slate-600 dark:text-slate-400 md:text-sm">
                        Sin resultados.
                      </p>
                    ) : null}
                  </div>

                  {selectedPayment && (
                    <div className="rounded-2xl border border-sky-300/70 bg-white p-4 text-[11px] text-slate-700 dark:border-sky-600/30 dark:bg-sky-950/10 dark:text-slate-300 md:col-span-2 md:text-xs">
                      <div className="flex flex-wrap items-start gap-2">
                        <span className="font-semibold">
                          Pago Nº{" "}
                          {formatAgencyNumber(
                            selectedPayment.agency_investment_id,
                          )}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {selectedPayment.operator_name || "Operador"}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatMoney(
                            selectedPayment.amount,
                            selectedPayment.currency,
                          )}
                        </span>
                      </div>
                      {selectedPayment.serviceIds &&
                        selectedPayment.serviceIds.length > 0 && (
                          <p className="mt-2 text-amber-700 dark:text-amber-300">
                            Este pago ya tiene servicios asociados. Al guardar
                            se reemplazarán.
                          </p>
                        )}
                      {loadingSelectedPaymentDetail && (
                        <p className="mt-2 text-slate-600 dark:text-slate-400">
                          Cargando servicios y asignaciones del pago...
                        </p>
                      )}
                    </div>
                  )}
                </Section>
              )}

              {/* PAGO: categoría / operador / crédito */}
              {action === "create" && (
                <Section
                  title="Pago"
                  desc="Definí categoría y operador."
                >
                  <Field id="category" label="Categoría" required>
                    {loadingPicks ? (
                      <div className="flex h-[42px] items-center">
                        <Spinner />
                      </div>
                    ) : (
                      <select
                        id="category"
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        className={`${inputBase} cursor-pointer appearance-none`}
                        required
                        disabled={operatorCategories.length === 0}
                      >
                        <option value="" disabled>
                          {operatorCategories.length
                            ? "Seleccionar…"
                            : "Sin categorías de Operador"}
                        </option>
                        {operatorCategories.map((c) => (
                          <option key={c.id_category} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>

                  <Field id="operator" label="Operador" required>
                    <OperatorPicker
                      inputId="operator"
                      operators={operatorPickerOptions}
                      valueId={selectedOperatorId}
                      onSelect={(operator) => setOperatorId(operator.id_operator)}
                      onClear={() => setOperatorId("")}
                      required
                      disabled={operators.length === 0}
                      placeholder={
                        operators.length
                          ? "Buscar operador por nombre o número..."
                          : "Sin operadores"
                      }
                    />
                    {selectedServices.length > 0 &&
                      operatorIdFromSelection == null && (
                        <p className="ml-1 mt-1 text-xs text-slate-600 dark:text-slate-400">
                          Seleccionaste servicios de operadores distintos. Elegí
                          uno manualmente.
                        </p>
                      )}
                  </Field>
                </Section>
              )}

              {selectedServices.length > 0 &&
                (action === "create" || selectedPayment) && (
                <Section
                  title="Ajustar monto por servicio"
                  desc="Asigná cuánto del pago corresponde a cada servicio seleccionado."
                  headerRight={
                    <button
                      type="button"
                      role="switch"
                      aria-checked={serviceAllocationsEnabled}
                      onClick={() =>
                        setServiceAllocationsEnabled(!serviceAllocationsEnabled)
                      }
                      className={[
                        "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                        serviceAllocationsEnabled
                          ? "bg-sky-500/70"
                          : "bg-slate-300 dark:bg-white/20",
                      ].join(" ")}
                    >
                      <span
                        className={[
                          "inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform",
                          serviceAllocationsEnabled
                            ? "translate-x-5"
                            : "translate-x-1",
                        ].join(" ")}
                      />
                    </button>
                  }
                >
                  <div
                    className={`md:col-span-2 ${
                      serviceAllocationsEnabled ? "" : "hidden"
                    }`}
                  >
                    <ServiceAllocationsEditor
                      services={selectedServices}
                      paymentCurrency={editorPaymentCurrency}
                      paymentAmount={editorPaymentAmount}
                      initialAllocations={
                        action === "attach" || isEditing ? attachInitialAllocations : undefined
                      }
                      groupExcess={!!groupId}
                      resetKey={allocationResetKey}
                      excessAction={excessAction}
                      onExcessActionChange={setExcessAction}
                      excessMissingAccountAction={excessMissingAccountAction}
                      onExcessMissingAccountActionChange={
                        setExcessMissingAccountAction
                      }
                      onSummaryChange={setAllocationSummary}
                    />
                    {groupId && (isHistorical || isExcessPending) && allocationSummary.excess > EXCESS_TOLERANCE && (
                      <label className="mt-3 flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={reconcileExcess}
                          onChange={(event) => setReconcileExcess(event.target.checked)}
                          className="mt-1"
                        />
                        Acreditar este excedente en Cuentas Corrientes al guardar, según la política elegida.
                      </label>
                    )}
                  </div>
                </Section>
              )}

              {action === "create" && (
                <Section
                  title="Pagos"
                  desc="Por línea definí importe, método, cuenta, moneda y ajuste del cobro."
                >
                  <div className="rounded-2xl border border-sky-300/70 bg-white p-4 text-[13px] text-slate-700 dark:border-sky-600/30 dark:bg-sky-950/10 dark:text-slate-200 md:col-span-2 md:text-sm">
                    <div className="flex flex-wrap items-center gap-4">
                      <span>
                        <b>Total pagado:</b>{" "}
                        {previewAmount || formatMoney(0, effectivePaymentCurrency)}
                      </span>
                      <span>
                        <b>Ajuste del cobro:</b>{" "}
                        {formatMoney(paymentsFeeTotalNum, effectivePaymentCurrency)}
                      </span>
                    </div>
                    {hasMixedPaymentCurrencies && (
                      <p className="mt-2 text-amber-700 dark:text-amber-300">
                        Todas las líneas de pago deben tener la misma moneda.
                      </p>
                    )}
                  </div>

                  <div className="space-y-3 md:col-span-2">
                    {paymentLines.map((line, idx) => {
                      const requiresAccountLine = !!requiresAccountMap.get(
                        norm(line.payment_method),
                      );
                      const filteredLineAccounts = getFilteredAccountsForCurrency(
                        line.payment_currency || effectivePaymentCurrency,
                      );
                      const lineFee = paymentLineFeeByKey[line.key] || 0;
                      const lineAmountNum = parseAmountInput(line.amount) ?? 0;
                      const lineImpact = round2(Math.max(0, lineAmountNum));
                      return (
                        <div
                          key={line.key}
                          className="rounded-2xl border border-sky-300/70 bg-white p-4 dark:border-sky-600/30 dark:bg-sky-950/10"
                        >
                          <div className="mb-3 flex items-center justify-between">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                              Pago Nº {idx + 1}
                            </p>
                            <button
                              type="button"
                              onClick={() => removePaymentLine(line.key)}
                              className="rounded-full border border-slate-300/80 bg-white/85 px-3 py-1 text-xs text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:bg-slate-800/70"
                              title="Quitar línea"
                            >
                              Quitar
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                            <div className="md:col-span-4">
                              <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                                Importe
                              </label>
                              <input
                                inputMode="decimal"
                                value={line.amount}
                                onChange={(e) =>
                                  setPaymentLineAmount(
                                    line.key,
                                    formatMoneyInput(
                                      e.target.value,
                                      line.payment_currency || effectivePaymentCurrency,
                                      {
                                        preferDotDecimal: shouldPreferDotDecimal(e),
                                      },
                                    ),
                                  )
                                }
                                placeholder={formatMoney(
                                  0,
                                  line.payment_currency || effectivePaymentCurrency,
                                )}
                                className={inputBase}
                              />
                            </div>

                            <div className="md:col-span-4">
                              <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                                Método
                              </label>
                              {loadingPicks ? (
                                <div className="flex h-[42px] items-center">
                                  <Spinner />
                                </div>
                              ) : (
                                <select
                                  value={line.payment_method}
                                  onChange={(e) =>
                                    setPaymentLineMethod(line.key, e.target.value)
                                  }
                                  className={`${inputBase} cursor-pointer appearance-none`}
                                  disabled={uiPaymentMethodOptions.length === 0}
                                >
                                  <option value="">
                                    {uiPaymentMethodOptions.length
                                      ? "Seleccionar método"
                                      : "Sin métodos habilitados"}
                                  </option>
                                  {uiPaymentMethodOptions.map((opt) => (
                                    <option key={`${line.key}-${opt}`} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>

                            <div className="md:col-span-4">
                              {line.payment_method === CREDIT_METHOD ? (
                                <div className="rounded-xl border border-sky-300/70 bg-white px-3 py-2 text-sm text-slate-700 dark:border-sky-600/30 dark:bg-sky-950/10 dark:text-slate-300">
                                  Impacta en cuenta corriente del operador.
                                </div>
                              ) : requiresAccountLine ? (
                                <>
                                  <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                                    Cuenta
                                  </label>
                                  <select
                                    value={line.account}
                                    onChange={(e) =>
                                      setPaymentLineAccount(line.key, e.target.value)
                                    }
                                    className={`${inputBase} cursor-pointer appearance-none`}
                                    disabled={accounts.length === 0}
                                  >
                                    <option value="">
                                      {filteredLineAccounts.length || accounts.length
                                        ? "Seleccionar cuenta"
                                        : "Sin cuentas habilitadas"}
                                    </option>
                                    {(filteredLineAccounts.length
                                      ? filteredLineAccounts
                                      : accounts
                                    ).map((a) => {
                                      const label = a.display_name || a.name;
                                      return (
                                        <option
                                          key={`${line.key}-${a.id_account}`}
                                          value={label}
                                        >
                                          {label}
                                        </option>
                                      );
                                    })}
                                  </select>
                                  {line.account && (
                                    <p className="ml-1 mt-1 text-xs text-slate-600 dark:text-slate-400">
                                      Moneda detectada:{" "}
                                      <b>{guessAccountCurrency(line.account) || "—"}</b>
                                    </p>
                                  )}
                                </>
                              ) : (
                                <div className="text-sm text-slate-600 dark:text-slate-400 md:pt-7">
                                  (No requiere cuenta)
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                            <div className="md:col-span-3">
                              <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                                Moneda del pago
                              </label>
                              {loadingPicks ? (
                                <div className="flex h-[42px] items-center">
                                  <Spinner />
                                </div>
                              ) : (
                                <select
                                  value={line.payment_currency}
                                  onChange={(e) =>
                                    setPaymentLineCurrency(line.key, e.target.value)
                                  }
                                  className={`${inputBase} cursor-pointer appearance-none`}
                                  disabled={currencyOptions.length === 0}
                                >
                                  <option value="">
                                    {currencyOptions.length
                                      ? "Moneda"
                                      : "Sin monedas habilitadas"}
                                  </option>
                                  {currencyOptions.map((code) => (
                                    <option key={`${line.key}-cur-${code}`} value={code}>
                                      {currencyDict[code]
                                        ? `${code} - ${currencyDict[code]}`
                                        : code}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>

                            <div className="md:col-span-3">
                              <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                                Ajuste del cobro
                              </label>
                              <select
                                value={line.fee_mode}
                                onChange={(e) =>
                                  setPaymentLineFeeMode(
                                    line.key,
                                    e.target.value as PaymentLineDraft["fee_mode"],
                                  )
                                }
                                className={`${inputBase} cursor-pointer appearance-none`}
                              >
                                <option value="NONE">Sin ajuste</option>
                                <option value="PERCENT">Porcentaje (%)</option>
                                <option value="FIXED">Monto fijo</option>
                              </select>
                            </div>

                            <div className="md:col-span-3">
                              <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                                Concepto
                              </label>
                              <select
                                value={
                                  line.fee_label ||
                                  DEFAULT_RECEIPT_ADJUSTMENT_LABEL
                                }
                                onChange={(e) =>
                                  setPaymentLineFeeLabel(line.key, e.target.value)
                                }
                                className={`${inputBase} cursor-pointer appearance-none`}
                                disabled={line.fee_mode === "NONE"}
                              >
                                {RECEIPT_ADJUSTMENT_LABELS.map((label) => (
                                  <option key={label} value={label}>
                                    {label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="md:col-span-3">
                              <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                                Valor del ajuste
                              </label>
                              <input
                                inputMode="decimal"
                                value={line.fee_value}
                                onChange={(e) => {
                                  const next =
                                    line.fee_mode === "FIXED"
                                      ? formatMoneyInput(
                                          e.target.value,
                                          line.payment_currency ||
                                            effectivePaymentCurrency,
                                          {
                                            preferDotDecimal:
                                              shouldPreferDotDecimal(e),
                                          },
                                        )
                                      : e.target.value;
                                  setPaymentLineFeeValue(line.key, next);
                                }}
                                placeholder={
                                  line.fee_mode === "PERCENT"
                                    ? "Ej: 5"
                                    : formatMoney(
                                        0,
                                        line.payment_currency ||
                                          effectivePaymentCurrency,
                                      )
                                }
                                disabled={line.fee_mode === "NONE"}
                                className={inputBase}
                              />
                            </div>

                            <div className="md:col-span-12">
                              <p className="ml-1 text-xs text-slate-600 dark:text-slate-400">
                                Total de la línea:{" "}
                                {formatMoney(
                                  lineImpact,
                                  line.payment_currency || effectivePaymentCurrency,
                                )}
                                {line.fee_mode !== "NONE"
                                  ? ` (Incluye ajuste: ${formatMoney(
                                      lineFee,
                                      line.payment_currency ||
                                        effectivePaymentCurrency,
                                    )})`
                                  : ""}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={addPaymentLine}
                        className="rounded-full border border-slate-300/80 bg-white/85 px-4 py-2 text-xs text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:bg-slate-800/70"
                      >
                        + Agregar línea
                      </button>

                    </div>
                  </div>
                </Section>
              )}

              {/* INFO CRÉDITO (si está activo) */}
              {action === "create" &&
                isOperatorCategory(category) &&
                payingWithCredit && (
                  <div
                    className="rounded-2xl border border-sky-300/70 bg-white p-4 text-[11px] leading-relaxed text-slate-700 dark:border-sky-600/30 dark:bg-sky-950/10 dark:text-slate-300 md:col-span-2 md:text-xs"
                    role="status"
                    aria-live="polite"
                  >
                    {!selectedOperatorId || !currency ? (
                      <p>
                        Elegí operador y moneda para validar la cuenta de
                        crédito.
                      </p>
                    ) : creditAccStatus === "checking" ? (
                      <div className="flex items-center gap-2">
                        <Spinner />
                        <span>
                          Verificando cuenta en {String(currency).toUpperCase()}
                          …
                        </span>
                      </div>
                    ) : creditAccStatus === "exists" ? (
                      <p className="text-emerald-700 dark:text-emerald-300">
                        ✓ Existe una cuenta de crédito en{" "}
                        {String(currency).toUpperCase()} para este operador.
                      </p>
                    ) : creditAccStatus === "creating" ? (
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-amber-700 dark:text-amber-300">
                          Creando cuenta de crédito en{" "}
                          {String(currency).toUpperCase()}…
                        </span>
                        <button
                          type="button"
                          className="rounded-full border border-sky-300/80 bg-sky-100/80 px-3 py-1 text-sky-900 shadow-sm shadow-sky-100/60 dark:border-sky-700 dark:bg-sky-900/25 dark:text-sky-100"
                          disabled
                        >
                          <Spinner />
                        </button>
                      </div>
                    ) : creditAccStatus === "missing" ? (
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-amber-700 dark:text-amber-300">
                          No existe cuenta de crédito en{" "}
                          {String(currency).toUpperCase()} para este operador.
                        </span>
                        <button
                          type="button"
                          onClick={handleCreateCreditAccount}
                          className="rounded-full border border-sky-300/80 bg-sky-100/80 px-3 py-1 text-sky-900 shadow-sm shadow-sky-100/60 transition-colors hover:bg-sky-100 dark:border-sky-700 dark:bg-sky-900/25 dark:text-sky-100 dark:hover:bg-sky-900/35"
                        >
                          {`Crear cuenta ${String(currency).toUpperCase()}`}
                        </button>
                      </div>
                    ) : creditAccStatus === "error" ? (
                      <p className="text-rose-700 dark:text-rose-300">
                        No se pudo verificar: {creditAccMsg}
                      </p>
                    ) : null}
                  </div>
                )}

              {/* CONVERSIÓN */}
              {action === "create" && showConversionSection && (
                <Section
                  title="Convertir moneda"
                  desc="Equivalencia manual entre lo pagado y la moneda del servicio."
                  headerRight={
                    <button
                      type="button"
                      role="switch"
                      aria-checked={conversionEnabled}
                      onClick={() => setConversionEnabled(!conversionEnabled)}
                      className={[
                        "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                        conversionEnabled
                          ? "bg-sky-500/70"
                          : "bg-slate-300 dark:bg-white/20",
                      ].join(" ")}
                    >
                      <span
                        className={[
                          "inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform",
                          conversionEnabled ? "translate-x-5" : "translate-x-1",
                        ].join(" ")}
                      />
                    </button>
                  }
                >
                  {conversionEnabled && (
                    <>
                      <Field id="base" label="Monto en moneda del servicio">
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            inputMode="decimal"
                            className={inputBase}
                            placeholder={formatMoney(
                              0,
                              baseCurrency || selectedCurrencies[0] || "ARS",
                            )}
                            value={baseAmount}
                            onChange={(e) =>
                              setBaseAmount(
                                formatMoneyInput(
                                  e.target.value,
                                  baseCurrency || selectedCurrencies[0] || "ARS",
                                  { preferDotDecimal: shouldPreferDotDecimal(e) },
                                ),
                              )
                            }
                          />
                          <select
                            className={`${inputBase} cursor-pointer appearance-none`}
                            value={baseCurrency}
                            onChange={(e) => {
                              const nextCurrency = e.target.value;
                              setBaseCurrency(nextCurrency);
                              if (baseAmount) {
                                setBaseAmount(
                                  formatMoneyInput(baseAmount, nextCurrency),
                                );
                              }
                            }}
                            disabled={currencyOptions.length === 0}
                          >
                            <option value="" disabled>
                              {currencyOptions.length ? "Moneda" : "Sin monedas"}
                            </option>
                            {currencyOptions.map((code) => (
                              <option key={`bc-${code}`} value={code}>
                                {code}
                              </option>
                            ))}
                          </select>
                        </div>
                        {previewBase && (
                          <div className="ml-1 mt-1 text-xs text-slate-600 dark:text-slate-400">
                            {previewBase}
                          </div>
                        )}
                      </Field>

                      <Field id="counter" label="Monto pagado">
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            inputMode="decimal"
                            className={inputBase}
                            placeholder={formatMoney(
                              0,
                              counterCurrency || effectivePaymentCurrency || "ARS",
                            )}
                            value={counterAmount}
                            onChange={(e) =>
                              setCounterAmount(
                                formatMoneyInput(
                                  e.target.value,
                                  counterCurrency || effectivePaymentCurrency,
                                  { preferDotDecimal: shouldPreferDotDecimal(e) },
                                ),
                              )
                            }
                          />
                          <select
                            className={`${inputBase} cursor-pointer appearance-none`}
                            value={counterCurrency}
                            onChange={(e) => {
                              const nextCurrency = e.target.value;
                              setCounterCurrency(nextCurrency);
                              if (counterAmount) {
                                setCounterAmount(
                                  formatMoneyInput(counterAmount, nextCurrency),
                                );
                              }
                            }}
                            disabled={currencyOptions.length === 0}
                          >
                            <option value="" disabled>
                              {currencyOptions.length ? "Moneda" : "Sin monedas"}
                            </option>
                            {currencyOptions.map((code) => (
                              <option key={`cc-${code}`} value={code}>
                                {code}
                              </option>
                            ))}
                          </select>
                        </div>
                        {previewCounter && (
                          <div className="ml-1 mt-1 text-xs text-slate-600 dark:text-slate-400">
                            {previewCounter}
                          </div>
                        )}
                      </Field>

                      <div className="text-xs text-slate-500 dark:text-slate-400 md:col-span-2">
                        Se guarda la equivalencia manual; no recalcula ni actualiza
                        tipos de cambio.
                      </div>
                    </>
                  )}
                </Section>
              )}

              {/* FECHA + DESCRIPCIÓN */}
              {action === "create" && (
                <Section title="Fecha y detalle">
                  <Field id="paid_at" label="Fecha de pago">
                    <input
                      id="paid_at"
                      type="date"
                      value={paidAt}
                      onChange={(e) => setPaidAt(e.target.value)}
                      className={`${inputBase} cursor-pointer`}
                    />
                  </Field>

                  <Field id="desc" label="Descripción" required>
                    <input
                      id="desc"
                      className={inputBase}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Concepto / detalle del pago…"
                      required
                    />
                  </Field>
                </Section>
              )}

              {/* ACTION BAR */}
              <div className="sticky bottom-0 z-10 -mx-5 flex flex-wrap justify-end gap-3 border-t border-sky-300/70 bg-white px-5 py-4 backdrop-blur-sm dark:border-sky-600/30 dark:bg-sky-950/10 md:-mx-6 md:px-6">
                {isEditing && (
                  <button
                    type="button"
                    onClick={() => {
                      onCancelEdit?.();
                      setVisible(false);
                    }}
                    className="rounded-full border border-slate-300/80 bg-white/85 px-6 py-2 text-[13px] text-slate-700 shadow-sm shadow-slate-900/10 transition active:scale-[0.98] dark:border-slate-600 dark:bg-slate-900/70 dark:text-slate-200 md:text-sm"
                  >
                    Cancelar edición
                  </button>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  aria-busy={loading}
                  className={`rounded-full border px-6 py-2 text-[13px] font-semibold shadow-sm shadow-slate-900/10 transition active:scale-[0.98] md:text-sm ${
                    loading
                      ? "cursor-not-allowed border-slate-300/60 bg-slate-200 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                      : "border-sky-300/80 bg-sky-100/80 text-sky-900 shadow-sky-100/60 hover:bg-sky-100 dark:border-sky-700 dark:bg-sky-900/25 dark:text-sky-100 dark:hover:bg-sky-900/35"
                  }`}
                  aria-label="Cargar pago al operador"
                >
                  {loading ? (
                    <Spinner />
                  ) : action === "attach" ? (
                    "Asociar pago"
                  ) : (
                    "Cargar pago"
                  )}
                </button>

              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
