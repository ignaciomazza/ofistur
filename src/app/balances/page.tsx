"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import Spinner from "@/components/Spinner";
import Link from "next/link";
import { toast, ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { authFetch } from "@/utils/authFetch";
import { useAuth } from "@/context/AuthContext";
import { computeBillingAdjustments } from "@/utils/billingAdjustments";
import { getGrossIncomeTaxAmountFromBillingOverride } from "@/utils/billingOverride";
import type { BillingAdjustmentConfig } from "@/types";
import {
  formatDateOnlyInBuenosAires,
  toDateKeyInBuenosAiresLegacySafe,
  todayDateKeyInBuenosAires,
} from "@/lib/buenosAiresDate";
import {
  downloadCsvFile,
  formatCsvNumber,
  toCsvHeaderRow,
  toCsvRow,
  type CsvRowCell,
} from "@/utils/csv";
import ExportSheetButton from "@/components/ui/ExportSheetButton";
import DetailedBalancesPanel from "@/components/balances/DetailedBalancesPanel";
import OperationOriginSelect from "@/components/finance/OperationOriginSelect";
import GroupFinancialReport from "@/components/groups/finance/GroupFinancialReport";
import type { OperationOrigin } from "@/lib/operationOrigin";
import {
  buildServiceFinancialRows,
  normalizeCurrency as normCurrency,
} from "./serviceRows";
import {
  unpaidCost,
  calculateBookingAmounts,
  type BookingFinancialInput,
} from "./bookingAmounts";

/* ================= Tipos ================= */

type UserLite = {
  id_user: number;
  first_name: string;
  last_name: string;
};
type CurrentUser = UserLite & { role?: string | null };

type CurrencyCode = "ARS" | "USD";

type ServiceForBalance = {
  id_service?: number | null;
  agency_service_id?: number | null;
  type?: string | null;
  description?: string | null;
  reference?: string | null;
  departure_date?: string | null;
  return_date?: string | null;
  sale_price: number;
  currency: CurrencyCode;
  card_interest?: number | null;
  cost_price?: number | null;
  operator_paid?: number;

  tax_21?: number | null;
  tax_105?: number | null;
  exempt?: number | null;
  other_taxes?: number | null;
  nonComputable?: number | null;
  taxableBase21?: number | null;
  taxableBase10_5?: number | null;
  taxableCardInterest?: number | null;
  vatOnCardInterest?: number | null;
  transfer_fee_amount?: number | string | null;
  transfer_fee_pct?: number | string | null;
  extra_costs_amount?: number | null;
  extra_taxes_amount?: number | null;
  totalCommissionWithoutVAT?: number | null;
  vatOnCommission21?: number | null;
  vatOnCommission10_5?: number | null;
  billing_override?: unknown;
  operator?: {
    id_operator?: number | null;
    agency_operator_id?: number | null;
    name?: string | null;
  } | null;
};

interface Booking extends BookingFinancialInput {
  id_booking: number;
  agency_booking_id?: number | null;
  public_id?: string | null;
  clientStatus: string;
  operatorStatus: string;
  status?: string;
  creation_date: string;
  departure_date?: string | null;
  return_date?: string | null;
  titular: {
    first_name: string;
    last_name: string;
  };
  user?: UserLite | null;
  services: ServiceForBalance[];
}

type BookingsAPI = {
  items: Booking[];
  nextCursor: number | null;
  error?: string;
};

/* ====== Impuestos por moneda ====== */

type TaxBucket = {
  iva21: number;
  iva105: number;
  iva21Comm: number;
  iva105Comm: number;
  exento: number;
  otros: number;
  noComp: number;
  cardIntBase: number;
  cardIntIVA: number;
  transf: number;
  base21: number;
  base105: number;
  commSinIVA: number;
  commNet: number;
  commWithVAT: number;
  total: number;
};

function makeEmptyTaxBucket(): TaxBucket {
  return {
    iva21: 0,
    iva105: 0,
    iva21Comm: 0,
    iva105Comm: 0,
    exento: 0,
    otros: 0,
    noComp: 0,
    cardIntBase: 0,
    cardIntIVA: 0,
    transf: 0,
    base21: 0,
    base105: 0,
    commSinIVA: 0,
    commNet: 0,
    commWithVAT: 0,
    total: 0,
  };
}

const TAX_CURRENCIES: CurrencyCode[] = ["ARS", "USD"];

/* ====== Tipo normalizado para la tabla / export ====== */

type NormalizedBooking = Booking & {
  _rowKey: string;
  _titularFull: string;
  _ownerFull: string;
  _saleNoInt: Record<CurrencyCode, number>;
  _salePending: boolean;
  _cost: Record<CurrencyCode, number>;
  _useBookingSaleTotal: boolean;
  _customerByService: ReturnType<
    typeof calculateBookingAmounts
  >["customerByService"];
  _operatorDebtByService: Record<CurrencyCode, number>[];
  _scheduledByService: Record<CurrencyCode, number>[];
  _excludedCurrencies: string[];
  _saleWithInt: Record<CurrencyCode, number>;
  _paid: Record<CurrencyCode, number>;
  _debt: Record<CurrencyCode, number>;
  _operatorPaid: Record<CurrencyCode, number>;
  _operatorDebt: Record<CurrencyCode, number>;
  _unpaidCost: Record<CurrencyCode, number>;
  _scheduled: Record<CurrencyCode, number>;
  _saleLabel: string;
  _paidLabel: string;
  _debtLabel: string;
  _operatorDebtLabel: string;
  _depDateKey: string;
  _retDateKey: string;
  _travelLabel: string;
  _taxByCurrency: Record<CurrencyCode, TaxBucket>;
};

type NormalizedServiceRow = {
  _rowKey: string;
  id_booking: number;
  agency_booking_id: number | null;
  public_id?: string | null;
  clientStatus: string;
  operatorStatus: string;
  creation_date: string;
  _titularFull: string;
  _ownerFull: string;
  _saleNoInt: Record<CurrencyCode, number>;
  _salePending: boolean;
  _cost: Record<CurrencyCode, number>;
  _paid: Record<CurrencyCode, number>;
  _debt: Record<CurrencyCode, number>;
  _operatorPaid: Record<CurrencyCode, number>;
  _operatorDebt: Record<CurrencyCode, number>;
  _unpaidCost: Record<CurrencyCode, number>;
  _scheduled: Record<CurrencyCode, number>;
  _saleLabel: string;
  _paidLabel: string;
  _debtLabel: string;
  _operatorDebtLabel: string;
  _depDateKey: string;
  _retDateKey: string;
  _travelLabel: string;
  _taxByCurrency: Record<CurrencyCode, TaxBucket>;
  _serviceType: string;
  _serviceDescription: string;
  _serviceReference: string;
  _serviceOperator: string;
  _serviceDepDateKey: string;
  _serviceRetDateKey: string;
  _serviceTravelLabel: string;
  _serviceId: number | null;
  _serviceAgencyId: number | null;
};

type BalanceRow = NormalizedBooking | NormalizedServiceRow;

type BalanceKpis = {
  count: number;
  sale: Record<CurrencyCode, number>;
  paid: Record<CurrencyCode, number>;
  debt: Record<CurrencyCode, number>;
  operatorPaid: Record<CurrencyCode, number>;
  operatorDebt: Record<CurrencyCode, number>;
};

type BalanceKpisByMode = {
  booking: BalanceKpis;
  service: BalanceKpis;
};

/* ================= Estilos compartidos (glass / sky) ================= */
const GLASS =
  "rounded-3xl border border-white/30 bg-white/10 backdrop-blur shadow-lg shadow-sky-900/10 dark:bg-white/10 dark:border-white/5";
const CHIP =
  "inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/10 backdrop-blur px-3 py-1.5 text-sm shadow-sm shadow-sky-900/5 dark:bg-white/10 dark:border-white/10";
const ICON_BTN =
  "rounded-3xl bg-sky-600/30 px-3 py-1.5 text-sm text-sky-950/80 hover:text-sky-950 dark:text-white shadow-sm shadow-sky-900/10 hover:bg-sky-600/30 border border-sky-600/30 active:scale-[.99] transition";
const PRIMARY_BTN =
  "rounded-3xl bg-sky-600/30 px-3 py-1.5 text-sm text-sky-950/80 hover:text-sky-950 dark:text-white shadow-sm shadow-sky-900/10 hover:bg-sky-600/30 border border-sky-600/30 active:scale-[.99] transition";
const BADGE =
  "inline-flex items-center justify-center rounded-full px-2.5 py-0.5 text-xs font-medium";

/* ================= Columnas visibles ================= */
type ViewMode = "booking" | "service";

type VisibleKey =
  | "id_booking"
  | "titular"
  | "owner"
  | "clientStatus"
  | "operatorStatus"
  | "creation_date"
  | "travel"
  | "service_type"
  | "service_description"
  | "service_reference"
  | "service_operator"
  | "service_travel"
  | "sale_total"
  | "cost_total"
  | "paid_total"
  | "debt_total"
  | "operator_paid"
  | "operator_debt"
  | "unpaid_cost"
  | "scheduled"
  | "tax_iva21"
  | "tax_iva105"
  | "tax_iva21_comm"
  | "tax_iva105_comm"
  | "tax_base21"
  | "tax_base105"
  | "tax_exento"
  | "tax_otros"
  | "tax_noComp"
  | "tax_transf"
  | "tax_cardBase"
  | "tax_cardIVA"
  | "tax_commNoVAT"
  | "tax_commNet"
  | "tax_commWithVAT"
  | "tax_total";

type ColumnDef = {
  key: VisibleKey;
  label: string;
  always?: boolean;
  modes?: ViewMode[];
};

const ALL_COLUMNS: ColumnDef[] = [
  { key: "id_booking", label: "Reserva", always: true },
  { key: "titular", label: "Titular", always: true },
  { key: "owner", label: "Vendedor" },
  { key: "clientStatus", label: "Estado pax" },
  { key: "operatorStatus", label: "Estado operador" },
  { key: "creation_date", label: "Creación" },
  { key: "travel", label: "Viaje", modes: ["booking"] },
  { key: "service_type", label: "Tipo servicio", modes: ["service"] },
  { key: "service_description", label: "Servicio", modes: ["service"] },
  { key: "service_reference", label: "Referencia", modes: ["service"] },
  { key: "service_operator", label: "Operador servicio", modes: ["service"] },
  { key: "service_travel", label: "Fechas servicio", modes: ["service"] },
  { key: "sale_total", label: "Venta (sin int.)" },
  { key: "cost_total", label: "Costo" },
  { key: "paid_total", label: "Cobrado" },
  { key: "debt_total", label: "Deuda" },
  { key: "operator_paid", label: "Pagado a operadores" },
  { key: "operator_debt", label: "Deuda operadores" },
  { key: "unpaid_cost", label: "Costo menos pagos" },
  { key: "scheduled", label: "Vencimientos pendientes" },
  { key: "tax_iva21", label: "IVA 21%" },
  { key: "tax_iva105", label: "IVA 10,5%" },
  { key: "tax_iva21_comm", label: "IVA 21% com." },
  { key: "tax_iva105_comm", label: "IVA 10,5% com." },
  { key: "tax_base21", label: "Gravado 21%" },
  { key: "tax_base105", label: "Gravado 10.5%" },
  { key: "tax_exento", label: "Exento" },
  { key: "tax_otros", label: "Otros" },
  { key: "tax_noComp", label: "No comp." },
  { key: "tax_transf", label: "Transf." },
  { key: "tax_cardBase", label: "Base int. tarjeta" },
  { key: "tax_cardIVA", label: "IVA int. tarjeta" },
  { key: "tax_commNoVAT", label: "Comisión s/IVA" },
  { key: "tax_commNet", label: "Comisión neta (costos + imp.)" },
  { key: "tax_commWithVAT", label: "Comisión c/IVA" },
  { key: "tax_total", label: "Total imp." },
];

type TaxColumnKey =
  | "tax_iva21"
  | "tax_iva105"
  | "tax_iva21_comm"
  | "tax_iva105_comm"
  | "tax_base21"
  | "tax_base105"
  | "tax_exento"
  | "tax_otros"
  | "tax_noComp"
  | "tax_transf"
  | "tax_cardBase"
  | "tax_cardIVA"
  | "tax_commNoVAT"
  | "tax_commNet"
  | "tax_commWithVAT"
  | "tax_total";

type NumericColumnKey =
  | "sale_total"
  | "cost_total"
  | "paid_total"
  | "debt_total"
  | "operator_paid"
  | "operator_debt"
  | "unpaid_cost"
  | "scheduled"
  | TaxColumnKey;

const TAX_FIELD_BY_COLUMN: Record<TaxColumnKey, keyof TaxBucket> = {
  tax_iva21: "iva21",
  tax_iva105: "iva105",
  tax_iva21_comm: "iva21Comm",
  tax_iva105_comm: "iva105Comm",
  tax_base21: "base21",
  tax_base105: "base105",
  tax_exento: "exento",
  tax_otros: "otros",
  tax_noComp: "noComp",
  tax_transf: "transf",
  tax_cardBase: "cardIntBase",
  tax_cardIVA: "cardIntIVA",
  tax_commNoVAT: "commSinIVA",
  tax_commNet: "commNet",
  tax_commWithVAT: "commWithVAT",
  tax_total: "total",
};

const NUMERIC_COLUMN_KEYS: NumericColumnKey[] = [
  "sale_total",
  "cost_total",
  "paid_total",
  "debt_total",
  "operator_paid",
  "operator_debt",
  "unpaid_cost",
  "scheduled",
  "tax_iva21",
  "tax_iva105",
  "tax_iva21_comm",
  "tax_iva105_comm",
  "tax_base21",
  "tax_base105",
  "tax_exento",
  "tax_otros",
  "tax_noComp",
  "tax_transf",
  "tax_cardBase",
  "tax_cardIVA",
  "tax_commNoVAT",
  "tax_commNet",
  "tax_commWithVAT",
  "tax_total",
];
const NUMERIC_COLUMN_SET = new Set<VisibleKey>(NUMERIC_COLUMN_KEYS);
const isNumericColumnKey = (key: VisibleKey): key is NumericColumnKey =>
  NUMERIC_COLUMN_SET.has(key);

/* ================= Utilidades ================= */
function formatDateAR(iso?: string | null) {
  const formatted = formatDateOnlyInBuenosAires(iso ?? null);
  return formatted === "-" ? "—" : formatted;
}
const toNum = (v: number | string | null | undefined) => {
  const n =
    typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : 0;
};
const TAKE = 120;

const CLIENT_STATUSES = ["Pendiente", "Pago", "Facturado"];
const OPERATOR_STATUSES = ["Pendiente", "Pago"];

/* ================= Page ================= */
export default function BalancesPage() {
  const { token, role: ctxRole } = useAuth();
  const [origin, setOrigin] = useState<OperationOrigin>("standard");
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const role = useMemo(
    () => (ctxRole || currentUser?.role || "").toLowerCase(),
    [ctxRole, currentUser?.role],
  );
  const currentUserId = currentUser?.id_user;
  const isVendor = role === "vendedor";
  const canPickOwner = [
    "gerente",
    "administrativo",
    "desarrollador",
    "lider",
  ].includes(role);
  const [calcMode, setCalcMode] = useState<"auto" | "manual" | null>(null);
  const [useBookingSaleTotal, setUseBookingSaleTotal] =
    useState<boolean>(false);
  const [transferFeePct, setTransferFeePct] = useState<number>(0.024);
  const [billingAdjustments, setBillingAdjustments] = useState<
    BillingAdjustmentConfig[]
  >([]);

  useEffect(() => {
    if (!token) {
      setCurrentUser(null);
      return;
    }
    const controller = new AbortController();
    (async () => {
      try {
        const res = await authFetch(
          "/api/user/profile",
          { cache: "no-store", signal: controller.signal },
          token || undefined,
        );
        if (!res.ok) throw new Error("No se pudo cargar tu perfil");
        const data = (await res.json()) as CurrentUser;
        if (!controller.signal.aborted) setCurrentUser(data);
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("[balances] profile fetch failed", err);
      }
    })();
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (!token) {
      setCalcMode(null);
      setUseBookingSaleTotal(false);
      setTransferFeePct(0.024);
      setBillingAdjustments([]);
      return;
    }
    const controller = new AbortController();
    (async () => {
      try {
        const res = await authFetch(
          "/api/service-calc-config",
          { cache: "no-store", signal: controller.signal },
          token || undefined,
        );
        if (!res.ok) throw new Error("No se pudo cargar Cálculo & Comisiones");
        const data = (await res.json()) as {
          billing_breakdown_mode?: string | null;
          transfer_fee_pct?: number | null;
          billing_adjustments?: BillingAdjustmentConfig[] | null;
          use_booking_sale_total?: boolean;
        };
        if (controller.signal.aborted) return;
        const mode =
          (data?.billing_breakdown_mode || "").toLowerCase() === "manual"
            ? "manual"
            : "auto";
        setCalcMode(mode);
        setUseBookingSaleTotal(Boolean(data.use_booking_sale_total));
        const pct = Number(data.transfer_fee_pct);
        setTransferFeePct(Number.isFinite(pct) ? pct : 0.024);
        setBillingAdjustments(
          Array.isArray(data.billing_adjustments)
            ? data.billing_adjustments
            : [],
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("[balances] calc config", err);
        setCalcMode(null);
        setUseBookingSaleTotal(false);
        setTransferFeePct(0.024);
        setBillingAdjustments([]);
        toast.error(
          err instanceof Error
            ? err.message
            : "No se pudo cargar Cálculo & Comisiones",
        );
      }
    })();
    return () => controller.abort();
  }, [token]);

  /* ---------- Filtros ---------- */
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [q, setQ] = useState("");
  const [ownerId, setOwnerId] = useState<number | 0>(0);
  const [clientStatusArr, setClientStatusArr] = useState<string[]>([]);
  const [operatorStatusArr, setOperatorStatusArr] = useState<string[]>([]);
  const [dateMode, setDateMode] = useState<"travel" | "creation">("travel");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  /* ---------- Datos tabla/paginación ---------- */
  const [data, setData] = useState<Booking[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [appliedListQuery, setAppliedListQuery] = useState("");
  const [pageInit, setPageInit] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("booking");

  /* ---------- Densidad / layout ---------- */
  type Density = "comfortable" | "compact";
  const [density, setDensity] = useState<Density>("comfortable");
  const STORAGE_KEY_COLS_BOOKING = "balances-columns-booking-v1";
  const STORAGE_KEY_COLS_SERVICE = "balances-columns-service-v1";
  const STORAGE_KEY_DENS = "balances-density-v1";

  useEffect(() => {
    const d = localStorage.getItem(STORAGE_KEY_DENS);
    if (d === "comfortable" || d === "compact") setDensity(d);
  }, []);
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_DENS, density);
  }, [density]);

  /* ---------- Formatos moneda ---------- */
  const fmtARS = useCallback(
    (v: number) =>
      new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: "ARS",
      }).format(v),
    [],
  );
  const fmtUSD = useCallback(
    (v: number) =>
      new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: "USD",
      })
        .format(v)
        .replace("US$", "U$D"),
    [],
  );

  const computeBookingAmounts = useCallback(
    (b: Booking) => calculateBookingAmounts(b, useBookingSaleTotal, calcMode),
    [useBookingSaleTotal, calcMode],
  );

  const sumTaxesByCurrency = useCallback(
    (services: Booking["services"]): Record<CurrencyCode, TaxBucket> => {
      const acc: Record<CurrencyCode, TaxBucket> = {
        ARS: makeEmptyTaxBucket(),
        USD: makeEmptyTaxBucket(),
      };

      services.forEach((s) => {
        const cur = normCurrency(s.currency);
        if (!cur) return;
        const bucket = acc[cur];

        const iva21 = toNum(s.tax_21);
        const iva105 = toNum(s.tax_105);
        const iva21Comm = toNum(s.vatOnCommission21);
        const iva105Comm = toNum(s.vatOnCommission10_5);
        const exento = toNum(s.exempt);
        const otros = toNum(s.other_taxes);
        const noComp = toNum(s.nonComputable);
        const base21 = toNum(s.taxableBase21);
        const base105 = toNum(s.taxableBase10_5);
        const cardIntBase = toNum(s.taxableCardInterest);
        const cardIntIVA = toNum(s.vatOnCardInterest);
        const commSinIVA = toNum(s.totalCommissionWithoutVAT);
        const commWithVAT = commSinIVA + iva21Comm + iva105Comm;

        const sale = toNum(s.sale_price);
        const pctRaw = s.transfer_fee_pct;
        const pct =
          pctRaw != null && String(pctRaw).trim() !== ""
            ? toNum(pctRaw)
            : transferFeePct;
        const transf =
          s.transfer_fee_amount != null
            ? toNum(s.transfer_fee_amount)
            : sale * (Number.isFinite(pct) ? pct : 0);
        const extraCosts = toNum(s.extra_costs_amount);
        const extraTaxes = toNum(s.extra_taxes_amount);
        const commNet = Math.max(
          commSinIVA - transf - extraCosts - extraTaxes,
          0,
        );

        bucket.iva21 += iva21;
        bucket.iva105 += iva105;
        bucket.iva21Comm += iva21Comm;
        bucket.iva105Comm += iva105Comm;
        bucket.exento += exento;
        bucket.otros += otros;
        bucket.noComp += noComp;
        bucket.base21 += base21;
        bucket.base105 += base105;
        bucket.cardIntBase += cardIntBase;
        bucket.cardIntIVA += cardIntIVA;
        bucket.transf += transf;
        bucket.commSinIVA += commSinIVA;
        bucket.commNet += commNet;
        bucket.commWithVAT += commWithVAT;

        bucket.total +=
          iva21 +
          iva105 +
          iva21Comm +
          iva105Comm +
          cardIntIVA +
          otros +
          noComp +
          transf;
      });

      return acc;
    },
    [transferFeePct],
  );

  const computeBookingCommissionBaseByCurrency = useCallback(
    (b: Booking, saleTotals: Record<CurrencyCode, number>) => {
      const costTotals: Record<CurrencyCode, number> = { ARS: 0, USD: 0 };
      const taxTotals: Record<CurrencyCode, number> = { ARS: 0, USD: 0 };
      const grossIncomeTaxTotals: Record<CurrencyCode, number> = {
        ARS: 0,
        USD: 0,
      };

      b.services.forEach((s) => {
        const cur = normCurrency(s.currency);
        if (!cur) return;
        costTotals[cur] = (costTotals[cur] || 0) + toNum(s.cost_price);
        taxTotals[cur] = (taxTotals[cur] || 0) + toNum(s.other_taxes);
        grossIncomeTaxTotals[cur] =
          (grossIncomeTaxTotals[cur] || 0) +
          getGrossIncomeTaxAmountFromBillingOverride(s.billing_override);
      });

      const out: Record<CurrencyCode, number> = { ARS: 0, USD: 0 };
      for (const cur of TAX_CURRENCIES) {
        const sale = saleTotals[cur] || 0;
        const cost = costTotals[cur] || 0;
        const taxes = taxTotals[cur] || 0;
        if (!sale && !cost && !taxes) continue;
        const commissionBeforeFee = Math.max(sale - cost - taxes, 0);
        const fee =
          sale * (Number.isFinite(transferFeePct) ? transferFeePct : 0);
        const adjustments = computeBillingAdjustments(
          billingAdjustments,
          sale,
          cost,
        ).total;
        const iibb = grossIncomeTaxTotals[cur] || 0;
        out[cur] = Math.max(commissionBeforeFee - fee - adjustments - iibb, 0);
      }

      return out;
    },
    [billingAdjustments, transferFeePct],
  );

  /* ---------- Normalizador reutilizable ---------- */
  const normalizeBooking = useCallback(
    (b: Booking): NormalizedBooking => {
      const titularFull =
        `${b.titular.last_name ?? ""} ${b.titular.first_name ?? ""}`.trim();
      const ownerFull =
        b.user?.first_name || b.user?.last_name
          ? `${b.user?.first_name || ""} ${b.user?.last_name || ""}`.trim()
          : "";

      const {
        saleNoInt,
        salePending,
        cost,
        saleWithInt,
        paid,
        debt,
        operatorPaid,
        operatorDebt,
        scheduled,
        scheduledByService,
        excludedCurrencies,
        operatorDebtByService,
        customerByService,
        useBookingSaleTotal: bookingSaleMode,
      } = computeBookingAmounts(b);

      const saleLabel = [
        saleNoInt.ARS ? fmtARS(saleNoInt.ARS) : "",
        saleNoInt.USD ? fmtUSD(saleNoInt.USD) : "",
      ]
        .filter(Boolean)
        .join(" y ");
      const paidLabel = [
        paid.ARS ? fmtARS(paid.ARS) : "",
        paid.USD ? fmtUSD(paid.USD) : "",
      ]
        .filter(Boolean)
        .join(" y ");
      const debtLabel = [
        debt.ARS ? fmtARS(debt.ARS) : "",
        debt.USD ? fmtUSD(debt.USD) : "",
      ]
        .filter(Boolean)
        .join(" y ");
      const operatorDebtLabel = [
        operatorDebt.ARS ? fmtARS(operatorDebt.ARS) : "",
        operatorDebt.USD ? fmtUSD(operatorDebt.USD) : "",
      ]
        .filter(Boolean)
        .join(" y ");

      const depDateKey =
        toDateKeyInBuenosAiresLegacySafe(b.departure_date ?? null) ?? "";
      const retDateKey =
        toDateKeyInBuenosAiresLegacySafe(b.return_date ?? null) ?? "";

      const taxByCurrency = sumTaxesByCurrency(b.services);
      if (bookingSaleMode) {
        const commNetByCur = computeBookingCommissionBaseByCurrency(
          b,
          saleNoInt,
        );
        for (const cur of TAX_CURRENCIES) {
          taxByCurrency[cur].commNet = commNetByCur[cur] || 0;
        }
      }
      return {
        ...b,
        _rowKey: `booking-${b.id_booking}`,
        _titularFull: titularFull,
        _ownerFull: ownerFull,
        _saleNoInt: saleNoInt,
        _salePending: salePending,
        _cost: cost,
        _saleWithInt: saleWithInt,
        _paid: paid,
        _debt: debt,
        _useBookingSaleTotal: bookingSaleMode,
        _customerByService: customerByService,
        _operatorDebtByService: operatorDebtByService,
        _operatorPaid: operatorPaid,
        _operatorDebt: operatorDebt,
        _unpaidCost: unpaidCost(cost, operatorPaid),
        _scheduled: scheduled,
        _scheduledByService: scheduledByService,
        _excludedCurrencies: excludedCurrencies,
        _saleLabel: saleLabel || "—",
        _paidLabel: paidLabel || "—",
        _debtLabel: debtLabel || "—",
        _operatorDebtLabel: operatorDebtLabel || "—",
        _depDateKey: depDateKey,
        _retDateKey: retDateKey,
        _travelLabel:
          depDateKey || retDateKey
            ? `${formatDateAR(b.departure_date)} – ${formatDateAR(b.return_date)}`
            : "—",
        _taxByCurrency: taxByCurrency,
      };
    },
    [
      fmtARS,
      fmtUSD,
      computeBookingAmounts,
      sumTaxesByCurrency,
      computeBookingCommissionBaseByCurrency,
    ],
  );

  /* ---------- Normalizados/derivados para la tabla ---------- */
  const normalized = useMemo<NormalizedBooking[]>(
    () => data.map((b) => normalizeBooking(b)),
    [data, normalizeBooking],
  );

  const buildServiceRowsForBooking = useCallback(
    (booking: NormalizedBooking): NormalizedServiceRow[] => {
      const financialRows = buildServiceFinancialRows({
        services: booking.services,
        bookingSaleNoInt: booking._saleNoInt,
        bookingPaid: booking._paid,
        bookingDebt: booking._debt,
        bookingOperatorDebt: booking._operatorDebt,
        bookingTaxByCurrency: booking._taxByCurrency,
        transferFeePct,
        useBookingSaleTotal: booking._useBookingSaleTotal,
        customerByService: booking._customerByService,
        operatorDebtByService: booking._operatorDebtByService,
      });

      const toMoneyLabel = (values: Record<CurrencyCode, number>): string => {
        const chunks: string[] = [];
        if (values.ARS) chunks.push(fmtARS(values.ARS));
        if (values.USD) chunks.push(fmtUSD(values.USD));
        return chunks.join(" y ") || "—";
      };

      return financialRows.map((service) => {
        const serviceTravelLabel =
          service.departure_date || service.return_date
            ? `${formatDateAR(
                typeof service.departure_date === "string"
                  ? service.departure_date
                  : null,
              )} – ${formatDateAR(
                typeof service.return_date === "string"
                  ? service.return_date
                  : null,
              )}`
            : "—";
        const serviceDepDateKey =
          toDateKeyInBuenosAiresLegacySafe(
            typeof service.departure_date === "string"
              ? service.departure_date
              : null,
          ) ?? "";
        const serviceRetDateKey =
          toDateKeyInBuenosAiresLegacySafe(
            typeof service.return_date === "string"
              ? service.return_date
              : null,
          ) ?? "";
        const serviceIdPart =
          service.agency_service_id ??
          service.id_service ??
          service.serviceIndex;

        return {
          _rowKey: `service-${booking.id_booking}-${serviceIdPart}-${service.serviceIndex}`,
          id_booking: booking.id_booking,
          agency_booking_id: booking.agency_booking_id ?? null,
          public_id: booking.public_id ?? null,
          clientStatus: booking.clientStatus,
          operatorStatus: booking.operatorStatus,
          creation_date: booking.creation_date,
          _titularFull: booking._titularFull,
          _ownerFull: booking._ownerFull,
          _saleNoInt: service.saleNoInt,
          _salePending: booking._salePending,
          _cost: service.cost,
          _paid: service.paid,
          _debt: service.debt,
          _operatorPaid: service.operatorPaid,
          _operatorDebt: service.operatorDebt,
          _unpaidCost: unpaidCost(service.cost, service.operatorPaid),
          _scheduled: booking._scheduledByService[service.serviceIndex] ?? {
            ARS: 0,
            USD: 0,
          },
          _saleLabel: toMoneyLabel(service.saleNoInt),
          _paidLabel: toMoneyLabel(service.paid),
          _debtLabel: toMoneyLabel(service.debt),
          _operatorDebtLabel: toMoneyLabel(service.operatorDebt),
          _depDateKey: booking._depDateKey,
          _retDateKey: booking._retDateKey,
          _travelLabel: booking._travelLabel,
          _taxByCurrency: service.taxByCurrency,
          _serviceType: service.type || "—",
          _serviceDescription: service.description || "—",
          _serviceReference: service.reference || "—",
          _serviceOperator: service.operator_name || "—",
          _serviceDepDateKey: serviceDepDateKey,
          _serviceRetDateKey: serviceRetDateKey,
          _serviceTravelLabel: serviceTravelLabel,
          _serviceId: service.id_service,
          _serviceAgencyId: service.agency_service_id,
        };
      });
    },
    [fmtARS, fmtUSD, transferFeePct],
  );

  const normalizedServices = useMemo<NormalizedServiceRow[]>(
    () => normalized.flatMap((booking) => buildServiceRowsForBooking(booking)),
    [buildServiceRowsForBooking, normalized],
  );

  /* ---------- Owners para selector ---------- */
  const ownersFromData = useMemo(() => {
    const map = new Map<number, string>();
    for (const b of normalized) {
      const id = b.user?.id_user;
      if (!id) continue;
      const name =
        b.user?.first_name || b.user?.last_name
          ? `${b.user?.first_name || ""} ${b.user?.last_name || ""}`.trim()
          : `N° ${id}`;
      map.set(id, name);
    }
    return Array.from(map.entries()).sort((a, b) =>
      a[1].localeCompare(b[1], "es"),
    );
  }, [normalized]);
  const [ownerCatalog, setOwnerCatalog] = useState<UserLite[]>([]);

  useEffect(() => {
    if (!token) {
      setOwnerCatalog([]);
      return;
    }
    if (!canPickOwner) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await authFetch(
          "/api/users",
          { cache: "no-store", signal: controller.signal },
          token || undefined,
        );
        if (!res.ok) throw new Error("No se pudieron cargar los vendedores");
        const list = (await res.json()) as (UserLite & {
          role?: string | null;
        })[];
        if (controller.signal.aborted) return;
        const cleaned = list
          .map((u) => ({
            id_user: u.id_user,
            first_name: u.first_name,
            last_name: u.last_name,
          }))
          .filter((u) => typeof u.id_user === "number");
        setOwnerCatalog(cleaned);
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("[balances] owners fetch", err);
        toast.error(
          err instanceof Error
            ? err.message
            : "No se pudieron cargar los vendedores",
        );
      }
    })();
    return () => controller.abort();
  }, [token, canPickOwner]);

  const ownerOptions = useMemo(() => {
    const map = new Map<number, string>();
    ownerCatalog.forEach((u) => {
      const label = `${u.first_name || ""} ${u.last_name || ""}`.trim();
      map.set(u.id_user, label || `N° ${u.id_user}`);
    });
    ownersFromData.forEach(([id, name]) => {
      if (!map.has(id)) map.set(id, name);
    });
    return Array.from(map.entries()).sort((a, b) =>
      a[1].localeCompare(b[1], "es"),
    );
  }, [ownerCatalog, ownersFromData]);
  const ownerLabelMap = useMemo(() => new Map(ownerOptions), [ownerOptions]);

  /* ---------- Forzar owner para vendedor ---------- */
  useEffect(() => {
    if (isVendor && currentUserId && ownerId !== currentUserId)
      setOwnerId(currentUserId);
  }, [isVendor, currentUserId, ownerId]);

  /* ---------- Columnas visibles ---------- */
  const defaultVisibleBooking: VisibleKey[] = [
    "id_booking",
    "titular",
    "owner",
    "clientStatus",
    "operatorStatus",
    "creation_date",
    "travel",
  ];
  const defaultVisibleService: VisibleKey[] = [
    "id_booking",
    "titular",
    "owner",
    "clientStatus",
    "operatorStatus",
    "creation_date",
    "service_type",
    "service_description",
    "service_reference",
    "service_operator",
    "service_travel",
  ];

  const [visibleBooking, setVisibleBooking] = useState<VisibleKey[]>(
    defaultVisibleBooking,
  );
  const [visibleService, setVisibleService] = useState<VisibleKey[]>(
    defaultVisibleService,
  );
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    try {
      const rawBooking = localStorage.getItem(STORAGE_KEY_COLS_BOOKING);
      if (rawBooking) {
        const parsedBooking = JSON.parse(rawBooking) as {
          visible?: VisibleKey[];
        };
        if (Array.isArray(parsedBooking.visible)) {
          setVisibleBooking(parsedBooking.visible);
        }
      }

      const rawService = localStorage.getItem(STORAGE_KEY_COLS_SERVICE);
      if (rawService) {
        const parsedService = JSON.parse(rawService) as {
          visible?: VisibleKey[];
        };
        if (Array.isArray(parsedService.visible)) {
          setVisibleService(parsedService.visible);
        }
      }
    } catch {
      // ignore
    }
  }, []);
  useEffect(() => {
    localStorage.setItem(
      STORAGE_KEY_COLS_BOOKING,
      JSON.stringify({ visible: visibleBooking }),
    );
  }, [visibleBooking]);
  useEffect(() => {
    localStorage.setItem(
      STORAGE_KEY_COLS_SERVICE,
      JSON.stringify({ visible: visibleService }),
    );
  }, [visibleService]);

  const columnsForMode = useMemo(
    () =>
      ALL_COLUMNS.filter((col) => !col.modes || col.modes.includes(viewMode)),
    [viewMode],
  );
  const allKeysForMode = useMemo(
    () => columnsForMode.map((col) => col.key),
    [columnsForMode],
  );
  const allKeysSetForMode = useMemo(
    () => new Set<VisibleKey>(allKeysForMode),
    [allKeysForMode],
  );
  const alwaysKeysForMode = useMemo(
    () => columnsForMode.filter((col) => col.always).map((col) => col.key),
    [columnsForMode],
  );
  const visibleCurrent =
    viewMode === "booking" ? visibleBooking : visibleService;
  const visibleCols = useMemo(
    () =>
      columnsForMode.filter(
        (col) => col.always || visibleCurrent.includes(col.key),
      ),
    [columnsForMode, visibleCurrent],
  );

  const toggleCol = (key: VisibleKey) => {
    if (viewMode === "booking") {
      setVisibleBooking((prev) =>
        prev.includes(key) ? prev.filter((col) => col !== key) : [...prev, key],
      );
      return;
    }
    setVisibleService((prev) =>
      prev.includes(key) ? prev.filter((col) => col !== key) : [...prev, key],
    );
  };

  type ColumnSection = {
    id: string;
    title: string;
    keys: VisibleKey[];
  };

  const pickerSections = useMemo<ColumnSection[]>(() => {
    const sections: ColumnSection[] = [
      {
        id: "identity",
        title: "Identificación",
        keys: ["id_booking", "titular", "owner"],
      },
      {
        id: "states",
        title: "Estados y Fechas",
        keys:
          viewMode === "booking"
            ? ["clientStatus", "operatorStatus", "creation_date", "travel"]
            : [
                "clientStatus",
                "operatorStatus",
                "creation_date",
                "service_travel",
              ],
      },
      ...(viewMode === "service"
        ? ([
            {
              id: "service",
              title: "Detalle Servicio",
              keys: [
                "service_type",
                "service_description",
                "service_reference",
                "service_operator",
              ],
            },
          ] satisfies ColumnSection[])
        : []),
      {
        id: "amounts",
        title: "Montos",
        keys: [
          "sale_total",
          "cost_total",
          "paid_total",
          "debt_total",
          "operator_paid",
          "operator_debt",
          "unpaid_cost",
          "scheduled",
        ],
      },
      {
        id: "taxes",
        title: "Impuestos y Comisiones",
        keys: [
          "tax_iva21",
          "tax_iva105",
          "tax_iva21_comm",
          "tax_iva105_comm",
          "tax_base21",
          "tax_base105",
          "tax_exento",
          "tax_otros",
          "tax_noComp",
          "tax_transf",
          "tax_cardBase",
          "tax_cardIVA",
          "tax_commNoVAT",
          "tax_commNet",
          "tax_commWithVAT",
          "tax_total",
        ],
      },
    ];

    return sections
      .map((section) => ({
        ...section,
        keys: section.keys.filter((key) => allKeysSetForMode.has(key)),
      }))
      .filter((section) => section.keys.length > 0);
  }, [allKeysSetForMode, viewMode]);

  const setSectionVisibility = (keys: VisibleKey[], shouldShow: boolean) => {
    const keySet = new Set(keys);
    const baseUpdater = (prev: VisibleKey[]) => {
      if (shouldShow) {
        return Array.from(new Set([...prev, ...keys]));
      }
      return prev.filter(
        (key) => !keySet.has(key) || alwaysKeysForMode.includes(key),
      );
    };
    if (viewMode === "booking") setVisibleBooking(baseUpdater);
    else setVisibleService(baseUpdater);
  };

  /* ---------- Ordenamiento ---------- */
  type SortKey =
    | "id_booking"
    | "titular"
    | "owner"
    | "clientStatus"
    | "operatorStatus"
    | "creation_date"
    | "travel"
    | "service_type"
    | "service_description"
    | "service_reference"
    | "service_operator"
    | "service_travel"
    | "sale_total"
    | "cost_total"
    | "paid_total"
    | "debt_total"
    | "operator_paid"
    | "operator_debt"
    | "unpaid_cost"
    | "scheduled"
    | "tax_iva21"
    | "tax_iva105"
    | "tax_iva21_comm"
    | "tax_iva105_comm"
    | "tax_base21"
    | "tax_base105"
    | "tax_exento"
    | "tax_otros"
    | "tax_noComp"
    | "tax_transf"
    | "tax_cardBase"
    | "tax_cardIVA"
    | "tax_commNoVAT"
    | "tax_commNet"
    | "tax_commWithVAT"
    | "tax_total";

  const [sortKey, setSortKey] = useState<SortKey>("creation_date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const setSort = (k: SortKey) => {
    setSortKey((prev) => {
      if (prev === k) {
        setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        return prev;
      }
      setSortDir("desc");
      return k;
    });
  };

  const isServiceRow = (row: BalanceRow): row is NormalizedServiceRow => {
    return "_serviceDescription" in row;
  };

  const getTaxFieldSum = (row: BalanceRow, field: keyof TaxBucket) => {
    const ars = row._taxByCurrency.ARS[field] || 0;
    const usd = row._taxByCurrency.USD[field] || 0;
    // le doy más peso al ARS para ordenar
    return ars * 1e6 + usd;
  };

  useEffect(() => {
    const serviceSortKeys = new Set<SortKey>([
      "service_type",
      "service_description",
      "service_reference",
      "service_operator",
      "service_travel",
    ]);
    if (viewMode === "booking" && serviceSortKeys.has(sortKey)) {
      setSortKey("creation_date");
      setSortDir("desc");
      return;
    }
    if (viewMode === "service" && sortKey === "travel") {
      setSortKey("service_travel");
      setSortDir("desc");
    }
  }, [sortKey, viewMode]);

  const rowsForMode = useMemo<BalanceRow[]>(
    () => (viewMode === "booking" ? normalized : normalizedServices),
    [normalized, normalizedServices, viewMode],
  );

  const compareRowsByCurrentSort = useCallback(
    (a: BalanceRow, b: BalanceRow) => {
      const dirMul = sortDir === "asc" ? 1 : -1;
      let va: number | string = 0;
      let vb: number | string = 0;

      switch (sortKey) {
        case "id_booking":
          va = a.agency_booking_id ?? a.id_booking;
          vb = b.agency_booking_id ?? b.id_booking;
          break;
        case "titular":
          va = a._titularFull || "";
          vb = b._titularFull || "";
          break;
        case "owner":
          va = a._ownerFull || "";
          vb = b._ownerFull || "";
          break;
        case "clientStatus":
          va = a.clientStatus || "";
          vb = b.clientStatus || "";
          break;
        case "operatorStatus":
          va = a.operatorStatus || "";
          vb = b.operatorStatus || "";
          break;
        case "creation_date":
          va = toDateKeyInBuenosAiresLegacySafe(a.creation_date) ?? "";
          vb = toDateKeyInBuenosAiresLegacySafe(b.creation_date) ?? "";
          break;
        case "travel":
          va = a._depDateKey || "";
          vb = b._depDateKey || "";
          break;
        case "service_type":
          va = isServiceRow(a) ? a._serviceType || "" : "";
          vb = isServiceRow(b) ? b._serviceType || "" : "";
          break;
        case "service_description":
          va = isServiceRow(a) ? a._serviceDescription || "" : "";
          vb = isServiceRow(b) ? b._serviceDescription || "" : "";
          break;
        case "service_reference":
          va = isServiceRow(a) ? a._serviceReference || "" : "";
          vb = isServiceRow(b) ? b._serviceReference || "" : "";
          break;
        case "service_operator":
          va = isServiceRow(a) ? a._serviceOperator || "" : "";
          vb = isServiceRow(b) ? b._serviceOperator || "" : "";
          break;
        case "service_travel":
          va = isServiceRow(a) ? a._serviceDepDateKey || "" : "";
          vb = isServiceRow(b) ? b._serviceDepDateKey || "" : "";
          break;
        case "sale_total":
          va = (a._saleNoInt.ARS || 0) * 1e6 + (a._saleNoInt.USD || 0);
          vb = (b._saleNoInt.ARS || 0) * 1e6 + (b._saleNoInt.USD || 0);
          break;
        case "cost_total":
          va = (a._cost.ARS || 0) * 1e6 + (a._cost.USD || 0);
          vb = (b._cost.ARS || 0) * 1e6 + (b._cost.USD || 0);
          break;
        case "paid_total":
          va = (a._paid.ARS || 0) * 1e6 + (a._paid.USD || 0);
          vb = (b._paid.ARS || 0) * 1e6 + (b._paid.USD || 0);
          break;
        case "debt_total":
          va = (a._debt.ARS || 0) * 1e6 + (a._debt.USD || 0);
          vb = (b._debt.ARS || 0) * 1e6 + (b._debt.USD || 0);
          break;
        case "operator_paid":
          va = (a._operatorPaid.ARS || 0) * 1e6 + (a._operatorPaid.USD || 0);
          vb = (b._operatorPaid.ARS || 0) * 1e6 + (b._operatorPaid.USD || 0);
          break;
        case "unpaid_cost":
          va = a._unpaidCost.ARS * 1e6 + a._unpaidCost.USD;
          vb = b._unpaidCost.ARS * 1e6 + b._unpaidCost.USD;
          break;
        case "scheduled":
          va = a._scheduled.ARS * 1e6 + a._scheduled.USD;
          vb = b._scheduled.ARS * 1e6 + b._scheduled.USD;
          break;
        case "operator_debt":
          va = (a._operatorDebt.ARS || 0) * 1e6 + (a._operatorDebt.USD || 0);
          vb = (b._operatorDebt.ARS || 0) * 1e6 + (b._operatorDebt.USD || 0);
          break;
        case "tax_iva21":
          va = getTaxFieldSum(a, "iva21");
          vb = getTaxFieldSum(b, "iva21");
          break;
        case "tax_iva105":
          va = getTaxFieldSum(a, "iva105");
          vb = getTaxFieldSum(b, "iva105");
          break;
        case "tax_iva21_comm":
          va = getTaxFieldSum(a, "iva21Comm");
          vb = getTaxFieldSum(b, "iva21Comm");
          break;
        case "tax_iva105_comm":
          va = getTaxFieldSum(a, "iva105Comm");
          vb = getTaxFieldSum(b, "iva105Comm");
          break;
        case "tax_base21":
          va = getTaxFieldSum(a, "base21");
          vb = getTaxFieldSum(b, "base21");
          break;
        case "tax_base105":
          va = getTaxFieldSum(a, "base105");
          vb = getTaxFieldSum(b, "base105");
          break;
        case "tax_exento":
          va = getTaxFieldSum(a, "exento");
          vb = getTaxFieldSum(b, "exento");
          break;
        case "tax_otros":
          va = getTaxFieldSum(a, "otros");
          vb = getTaxFieldSum(b, "otros");
          break;
        case "tax_noComp":
          va = getTaxFieldSum(a, "noComp");
          vb = getTaxFieldSum(b, "noComp");
          break;
        case "tax_transf":
          va = getTaxFieldSum(a, "transf");
          vb = getTaxFieldSum(b, "transf");
          break;
        case "tax_cardBase":
          va = getTaxFieldSum(a, "cardIntBase");
          vb = getTaxFieldSum(b, "cardIntBase");
          break;
        case "tax_cardIVA":
          va = getTaxFieldSum(a, "cardIntIVA");
          vb = getTaxFieldSum(b, "cardIntIVA");
          break;
        case "tax_commNoVAT":
          va = getTaxFieldSum(a, "commSinIVA");
          vb = getTaxFieldSum(b, "commSinIVA");
          break;
        case "tax_commNet":
          va = getTaxFieldSum(a, "commNet");
          vb = getTaxFieldSum(b, "commNet");
          break;
        case "tax_commWithVAT":
          va = getTaxFieldSum(a, "commWithVAT");
          vb = getTaxFieldSum(b, "commWithVAT");
          break;
        case "tax_total":
          va = getTaxFieldSum(a, "total");
          vb = getTaxFieldSum(b, "total");
          break;
      }

      if (typeof va === "string" && typeof vb === "string") {
        return va.localeCompare(vb, "es") * dirMul;
      }
      return ((va as number) - (vb as number)) * dirMul;
    },
    [sortDir, sortKey],
  );

  const sortRowsByCurrentSort = useCallback(
    (rows: BalanceRow[]) => [...rows].sort(compareRowsByCurrentSort),
    [compareRowsByCurrentSort],
  );

  const sortedRows = useMemo(
    () => sortRowsByCurrentSort(rowsForMode),
    [rowsForMode, sortRowsByCurrentSort],
  );

  const [fullKpis, setFullKpis] = useState<BalanceKpisByMode | null>(null);
  const [fullKpisLoading, setFullKpisLoading] = useState(false);
  const totalsAbortRef = useRef<AbortController | null>(null);

  /* ---------- Fetch page / aplicar ---------- */
  const buildQS = useCallback(
    (withCursor?: number | null, opts?: { take?: number }) => {
      const qs = new URLSearchParams();
      if (q.trim()) qs.append("q", q.trim());

      // owner (según permisos)
      const wantedUserId =
        isVendor && currentUserId ? currentUserId : canPickOwner ? ownerId : 0;
      if (wantedUserId) qs.append("userId", String(wantedUserId));

      // estados
      if (clientStatusArr.length)
        qs.append("clientStatus", clientStatusArr.join(","));
      if (operatorStatusArr.length)
        qs.append("operatorStatus", operatorStatusArr.join(","));

      // fechas según modo
      if (dateMode === "creation") {
        if (from) qs.append("creationFrom", from);
        if (to) qs.append("creationTo", to);
      } else {
        if (from) qs.append("from", from);
        if (to) qs.append("to", to);
      }

      // paginación
      qs.append("take", String(opts?.take ?? TAKE));
      if (withCursor !== undefined && withCursor !== null)
        qs.append("cursor", String(withCursor));
      qs.append("includeOperatorDues", "1");

      return qs;
    },
    [
      q,
      isVendor,
      currentUserId,
      canPickOwner,
      ownerId,
      clientStatusArr,
      operatorStatusArr,
      dateMode,
      from,
      to,
    ],
  );

  const fetchPage = useCallback(
    async (resetList: boolean) => {
      setLoading(true);
      try {
        const qs = buildQS(resetList ? undefined : cursor);
        if (resetList) {
          const appliedQS = new URLSearchParams(qs.toString());
          appliedQS.delete("cursor");
          appliedQS.delete("take");
          setAppliedListQuery(appliedQS.toString());
        }
        const res = await authFetch(
          `/api/bookings?${qs.toString()}`,
          { cache: "no-store" },
          token || undefined,
        );
        const json: BookingsAPI = await res.json();
        if (!res.ok) throw new Error(json?.error || "Error al cargar reservas");

        setData((prev) => (resetList ? json.items : [...prev, ...json.items]));
        setCursor(json.nextCursor ?? null);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Error al cargar reservas";
        toast.error(msg);
      } finally {
        setLoading(false);
        setPageInit(true);
      }
    },
    [buildQS, cursor, token],
  );

  const fetchTotals = useCallback(async () => {
    if (!token || !calcMode) {
      setFullKpis(null);
      setFullKpisLoading(false);
      return;
    }

    totalsAbortRef.current?.abort();
    const controller = new AbortController();
    totalsAbortRef.current = controller;
    setFullKpisLoading(true);
    setFullKpis(null);

    const createKpis = (): BalanceKpis => ({
      count: 0,
      sale: { ARS: 0, USD: 0 },
      paid: { ARS: 0, USD: 0 },
      debt: { ARS: 0, USD: 0 },
      operatorPaid: { ARS: 0, USD: 0 },
      operatorDebt: { ARS: 0, USD: 0 },
    });
    const bookingKpis = createKpis();
    const serviceKpis = createKpis();

    try {
      let next: number | null = null;
      for (let i = 0; i < 2000; i++) {
        const qs = buildQS(next, { take: 100 });
        const res = await authFetch(
          `/api/bookings?${qs.toString()}`,
          { cache: "no-store", signal: controller.signal },
          token || undefined,
        );
        const json: BookingsAPI = await res.json();
        if (!res.ok) throw new Error(json?.error || "Error al cargar totales");

        const items = Array.isArray(json.items) ? json.items : [];

        for (const b of items) {
          const amounts = computeBookingAmounts(b);
          bookingKpis.count += 1;
          bookingKpis.sale.ARS += amounts.saleNoInt.ARS || 0;
          bookingKpis.sale.USD += amounts.saleNoInt.USD || 0;
          bookingKpis.paid.ARS += amounts.paid.ARS || 0;
          bookingKpis.paid.USD += amounts.paid.USD || 0;
          bookingKpis.debt.ARS += amounts.debt.ARS || 0;
          bookingKpis.debt.USD += amounts.debt.USD || 0;
          bookingKpis.operatorPaid.ARS += amounts.operatorPaid.ARS || 0;
          bookingKpis.operatorDebt.ARS += amounts.operatorDebt.ARS || 0;
          bookingKpis.operatorPaid.USD += amounts.operatorPaid.USD || 0;
          bookingKpis.operatorDebt.USD += amounts.operatorDebt.USD || 0;

          const serviceRows = buildServiceFinancialRows({
            services: b.services,
            bookingSaleNoInt: amounts.saleNoInt,
            bookingPaid: amounts.paid,
            bookingDebt: amounts.debt,
            bookingOperatorDebt: amounts.operatorDebt,
            transferFeePct,
            useBookingSaleTotal: amounts.useBookingSaleTotal,
            customerByService: amounts.customerByService,
            operatorDebtByService: amounts.operatorDebtByService,
          });
          serviceKpis.count += serviceRows.filter(
            (row) => row.id_service != null,
          ).length;
          for (const row of serviceRows) {
            serviceKpis.sale.ARS += row.saleNoInt.ARS || 0;
            serviceKpis.sale.USD += row.saleNoInt.USD || 0;
            serviceKpis.paid.ARS += row.paid.ARS || 0;
            serviceKpis.paid.USD += row.paid.USD || 0;
            serviceKpis.debt.ARS += row.debt.ARS || 0;
            serviceKpis.debt.USD += row.debt.USD || 0;
            serviceKpis.operatorPaid.ARS += row.operatorPaid.ARS || 0;
            serviceKpis.operatorDebt.ARS += row.operatorDebt.ARS || 0;
            serviceKpis.operatorPaid.USD += row.operatorPaid.USD || 0;
            serviceKpis.operatorDebt.USD += row.operatorDebt.USD || 0;
          }
        }

        next = json.nextCursor ?? null;
        if (next === null || items.length === 0) break;
      }

      if (!controller.signal.aborted) {
        setFullKpis({
          booking: bookingKpis,
          service: serviceKpis,
        });
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      const msg = e instanceof Error ? e.message : "Error al cargar totales";
      toast.error(msg);
      setFullKpis(null);
    } finally {
      if (!controller.signal.aborted) setFullKpisLoading(false);
    }
  }, [buildQS, calcMode, computeBookingAmounts, token, transferFeePct]);

  const handleSearch = () => {
    setCursor(null);
    setData([]);
    fetchPage(true);
    void fetchTotals();
  };

  useEffect(() => {
    if (data.length === 0 && !loading) {
      fetchPage(true);
      void fetchTotals();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!calcMode || !token) return;
    void fetchTotals();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calcMode, token, useBookingSaleTotal]);

  useEffect(() => {
    return () => {
      totalsAbortRef.current?.abort();
    };
  }, []);

  /* ---------- Helpers de impuestos para UI / CSV ---------- */

  function formatTaxField(b: BalanceRow, field: keyof TaxBucket): string {
    const parts: string[] = [];
    for (const code of TAX_CURRENCIES) {
      const bucket = b._taxByCurrency[code];
      if (!bucket) continue;
      const value = bucket[field];
      if (!value) continue;
      const fmt = code === "ARS" ? fmtARS : fmtUSD;
      parts.push(fmt(value));
    }
    return parts.join(" / ");
  }

  const renderTaxCell = (
    b: BalanceRow,
    field: keyof TaxBucket,
    tdKey: string,
    rowPad: string,
  ) => {
    const label = formatTaxField(b, field);
    return (
      <td key={tdKey} className={`px-4 ${rowPad} text-center`}>
        {label || <span className="opacity-60">—</span>}
      </td>
    );
  };

  const formatCurrencyTotals = useCallback(
    (values: Record<CurrencyCode, number>) =>
      [
        values.ARS ? fmtARS(values.ARS) : "",
        values.USD ? fmtUSD(values.USD) : "",
      ]
        .filter(Boolean)
        .join(" y ") || "—",
    [fmtARS, fmtUSD],
  );

  const getNumericColumnValues = useCallback(
    (b: BalanceRow, key: NumericColumnKey): Record<CurrencyCode, number> => {
      if (key === "sale_total") return b._saleNoInt;
      if (key === "cost_total") return b._cost;
      if (key === "paid_total") return b._paid;
      if (key === "debt_total") return b._debt;
      if (key === "operator_paid") return b._operatorPaid;
      if (key === "scheduled") return b._scheduled;
      if (key === "unpaid_cost") return b._unpaidCost;
      if (key === "operator_debt") return b._operatorDebt;

      const taxField = TAX_FIELD_BY_COLUMN[key as TaxColumnKey];
      return {
        ARS: b._taxByCurrency.ARS[taxField] || 0,
        USD: b._taxByCurrency.USD[taxField] || 0,
      };
    },
    [],
  );

  const totalsByColumn = useMemo(() => {
    const out = new Map<VisibleKey, Record<CurrencyCode, number>>();
    const numericVisible = visibleCols
      .map((col) => col.key)
      .filter(isNumericColumnKey);

    for (const key of numericVisible) {
      out.set(key, { ARS: 0, USD: 0 });
    }

    for (const row of sortedRows) {
      for (const key of numericVisible) {
        const values = getNumericColumnValues(row, key);
        const totals = out.get(key);
        if (!totals) continue;
        totals.ARS += values.ARS || 0;
        totals.USD += values.USD || 0;
      }
    }

    return out;
  }, [getNumericColumnValues, sortedRows, visibleCols]);

  /* ---------- CSV (full-scan, no sólo lo cargado) ---------- */
  const toTextCellValue = (col: VisibleKey, b: BalanceRow): string => {
    switch (col) {
      case "id_booking":
        return String(b.agency_booking_id ?? b.id_booking);
      case "titular":
        return b._titularFull || "";
      case "owner":
        return b._ownerFull || "";
      case "clientStatus":
        return b.clientStatus || "";
      case "operatorStatus":
        return b.operatorStatus || "";
      case "creation_date":
        return formatDateAR(b.creation_date);
      case "travel":
        return b._travelLabel;
      case "service_type":
        return isServiceRow(b) ? b._serviceType : "";
      case "service_description":
        return isServiceRow(b) ? b._serviceDescription : "";
      case "service_reference":
        return isServiceRow(b) ? b._serviceReference : "";
      case "service_operator":
        return isServiceRow(b) ? b._serviceOperator : "";
      case "service_travel":
        return isServiceRow(b) ? b._serviceTravelLabel : "";
      default:
        return "";
    }
  };

  const getExportCurrencies = (
    row: BalanceRow,
    numericKeys: NumericColumnKey[],
  ): CurrencyCode[] => {
    if (numericKeys.length === 0) return ["ARS"];
    const hasARS = numericKeys.some(
      (key) => Math.abs(getNumericColumnValues(row, key).ARS || 0) > 0,
    );
    const hasUSD = numericKeys.some(
      (key) => Math.abs(getNumericColumnValues(row, key).USD || 0) > 0,
    );
    if (hasARS && hasUSD) return ["ARS", "USD"];
    if (hasUSD) return ["USD"];
    return ["ARS"];
  };

  const downloadCSV = async () => {
    if (exportingCsv) return;
    if (!calcMode) {
      toast.error(
        "Esperá a que se cargue la configuración de la agencia para exportar.",
      );
      return;
    }
    setExportingCsv(true);
    try {
      const textColumns = visibleCols.filter(
        (col) => !isNumericColumnKey(col.key),
      );
      const numericColumns = visibleCols.filter((col) =>
        isNumericColumnKey(col.key),
      );
      const numericKeys = numericColumns.map(
        (col) => col.key as NumericColumnKey,
      );
      const headers = [
        ...textColumns.map((col) => col.label),
        "Moneda",
        ...numericColumns.map((col) => col.label),
      ];

      // Full-scan con paginado
      let next: number | null = null;
      const fullRows: BalanceRow[] = [];
      const excluded = new Set<string>();
      const fallbackQuery = buildQS(undefined);
      fallbackQuery.delete("cursor");
      fallbackQuery.delete("take");
      const baseFilters = new URLSearchParams(
        appliedListQuery || fallbackQuery.toString(),
      );

      for (let i = 0; i < 200; i++) {
        const qs = new URLSearchParams(baseFilters.toString());
        qs.set("take", String(TAKE));
        if (next != null) qs.set("cursor", String(next));
        const res = await authFetch(
          `/api/bookings?${qs.toString()}`,
          { cache: "no-store" },
          token || undefined,
        );
        const json: BookingsAPI = await res.json();
        if (!res.ok) throw new Error(json?.error || "Error al exportar CSV");

        const pageNorm: NormalizedBooking[] = json.items.map((b) =>
          normalizeBooking(b),
        );
        pageNorm.forEach((row) =>
          row._excludedCurrencies.forEach((c) => excluded.add(c)),
        );
        const pageRows: BalanceRow[] =
          viewMode === "booking"
            ? pageNorm
            : pageNorm.flatMap((b) => buildServiceRowsForBooking(b));
        fullRows.push(...pageRows);

        next = json.nextCursor ?? null;
        if (next === null) break;
      }

      if (excluded.size)
        toast.warn(
          "El archivo solo incluye ARS y USD. Quedaron fuera los importes en " +
            [...excluded].join(", ") +
            ".",
        );
      const includeSaleStatus =
        numericKeys.some(
          (key) => key === "sale_total" || key === "debt_total",
        ) && fullRows.some((row) => row._salePending);
      if (includeSaleStatus) headers.push("Estado de venta");
      const orderedRows = sortRowsByCurrentSort(fullRows);
      const rows: string[] = [];
      for (const row of orderedRows) {
        const currencies = getExportCurrencies(row, numericKeys);
        for (const currency of currencies) {
          const rowCells: CsvRowCell[] = [
            ...textColumns.map((col) => ({
              value: toTextCellValue(col.key, row),
            })),
            { value: currency },
            ...numericColumns.map((col) => {
              const key = col.key as NumericColumnKey;
              const amount = getNumericColumnValues(row, key)[currency] || 0;
              return { value: formatCsvNumber(amount), numeric: true };
            }),
          ];
          if (includeSaleStatus)
            rowCells.push({
              value: row._salePending ? "Total sin cargar" : "",
            });
          rows.push(toCsvRow(rowCells));
        }
      }

      const csv = [toCsvHeaderRow(headers), ...rows].join("\r\n");
      const filePrefix = viewMode === "booking" ? "reservas" : "servicios";
      downloadCsvFile(csv, `${filePrefix}_${todayDateKeyInBuenosAires()}.csv`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Error al descargar CSV";
      toast.error(msg);
    } finally {
      setExportingCsv(false);
    }
  };

  /* ---------- Acciones filtros ---------- */
  const clearFilters = () => {
    setQ("");
    setClientStatusArr([]);
    setOperatorStatusArr([]);
    setDateMode("travel");
    setFrom("");
    setTo("");
    if (!isVendor) setOwnerId(0);
  };
  const activeFilters = useMemo(() => {
    const chips: { key: string; label: string }[] = [];
    const trimmedQ = q.trim();
    if (trimmedQ) chips.push({ key: "q", label: `Búsqueda: "${trimmedQ}"` });
    if (ownerId && (!isVendor || canPickOwner)) {
      const label =
        ownerLabelMap.get(ownerId) ||
        (isVendor && currentUserId === ownerId
          ? "Mis reservas"
          : `N° ${ownerId}`);
      chips.push({ key: "owner", label: `Vendedor: ${label}` });
    }
    if (clientStatusArr.length)
      chips.push({
        key: "clientStatus",
        label: `Estado pax: ${clientStatusArr.join(", ")}`,
      });
    if (operatorStatusArr.length)
      chips.push({
        key: "operatorStatus",
        label: `Estado operador: ${operatorStatusArr.join(", ")}`,
      });
    if (from || to) {
      const range = `${from ? formatDateAR(from) : "—"} – ${to ? formatDateAR(to) : "—"}`;
      const title = dateMode === "creation" ? "Creación" : "Viaje";
      chips.push({ key: "date", label: `Fecha (${title}): ${range}` });
    }
    return chips;
  }, [
    q,
    ownerId,
    isVendor,
    canPickOwner,
    ownerLabelMap,
    currentUserId,
    clientStatusArr,
    operatorStatusArr,
    from,
    to,
    dateMode,
  ]);
  const activeFilterCount = activeFilters.length;

  /* ================= UI ================= */
  const rowPad = density === "compact" ? "py-1.5" : "py-2.5";
  const kpiPlaceholder = fullKpisLoading ? "Calculando..." : "—";
  const kpisForHeader = fullKpis ? fullKpis[viewMode] : null;
  const modeLabel = viewMode === "booking" ? "reservas" : "servicios";
  const loadedRowsForMode = rowsForMode.length;

  return (
    <ProtectedRoute>
      <div>
        {origin === "groups" ? (
          <h1 className="mb-4 text-xl font-semibold">Saldos grupales</h1>
        ) : null}
        <div className="mb-4">
          <OperationOriginSelect value={origin} onChange={setOrigin} />
        </div>
        {appliedListQuery ? (
          <GroupFinancialReport
            token={token}
            origin={origin}
            context="balances"
            query={appliedListQuery}
            standardReady={!!kpisForHeader && !fullKpisLoading}
            standard={Object.fromEntries(
              (["ARS", "USD"] as const).map((currency) => [
                currency,
                {
                  sale: kpisForHeader?.sale[currency] ?? 0,
                  paid: kpisForHeader?.paid[currency] ?? 0,
                  balance: kpisForHeader?.debt[currency] ?? 0,
                },
              ]),
            )}
          />
        ) : null}
        {origin === "all" ? (
          <p className="mb-3 text-sm font-semibold">
            Detalle y exportación de reservas habituales
          </p>
        ) : null}
        {/* Title + KPIs */}
        <div
          style={origin === "groups" ? { display: "none" } : undefined}
          className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"
        >
          <div>
            <h1 className="text-xl font-semibold text-sky-950 dark:text-white">
              Saldos / Reservas
            </h1>
            <p className="text-sm opacity-70">
              Visualizá ventas, cobros, deuda e impuestos por {modeLabel} en ARS
              y USD.
            </p>
            {normalized.some((b) => b._excludedCurrencies.length > 0) && (
              <p role="status" className="text-sm font-medium">
                Quedan fuera de los totales y del archivo los importes en{" "}
                {[
                  ...new Set(normalized.flatMap((b) => b._excludedCurrencies)),
                ].join(", ")}
                .
              </p>
            )}
            <p className="text-xs opacity-75">
              La deuda del operador usa los vencimientos cuando existen. Para
              comparar con el costo, elegí «Costo menos pagos».
              {viewMode === "service" &&
                normalized.some((b) => b._useBookingSaleTotal) &&
                " En paquetes, el reparto por servicio es estimativo."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <ChipKPI
              label="Total"
              value={kpisForHeader ? kpisForHeader.count : kpiPlaceholder}
            />
            <ChipKPI
              label="Venta"
              value={
                kpisForHeader
                  ? [
                      kpisForHeader.sale.ARS
                        ? fmtARS(kpisForHeader.sale.ARS)
                        : "",
                      kpisForHeader.sale.USD
                        ? fmtUSD(kpisForHeader.sale.USD)
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" y ") || "—"
                  : kpiPlaceholder
              }
            />
            <ChipKPI
              label="Cobrado"
              value={
                kpisForHeader
                  ? [
                      kpisForHeader.paid.ARS
                        ? fmtARS(kpisForHeader.paid.ARS)
                        : "",
                      kpisForHeader.paid.USD
                        ? fmtUSD(kpisForHeader.paid.USD)
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" y ") || "—"
                  : kpiPlaceholder
              }
            />
            <ChipKPI
              label="Deuda"
              value={
                kpisForHeader
                  ? [
                      kpisForHeader.debt.ARS
                        ? fmtARS(kpisForHeader.debt.ARS)
                        : "",
                      kpisForHeader.debt.USD
                        ? fmtUSD(kpisForHeader.debt.USD)
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" y ") || "—"
                  : kpiPlaceholder
              }
            />
            <ChipKPI
              label="Pagado a operadores"
              value={
                kpisForHeader
                  ? formatCurrencyTotals(kpisForHeader.operatorPaid)
                  : kpiPlaceholder
              }
            />
            <ChipKPI
              label="Deuda operadores"
              value={
                kpisForHeader
                  ? [
                      kpisForHeader.operatorDebt.ARS
                        ? fmtARS(kpisForHeader.operatorDebt.ARS)
                        : "",
                      kpisForHeader.operatorDebt.USD
                        ? fmtUSD(kpisForHeader.operatorDebt.USD)
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" y ") || "—"
                  : kpiPlaceholder
              }
            />
          </div>
        </div>

        {calcMode === "manual" && (
          <div
            className={`${GLASS} mb-6 border-amber-400/30 bg-amber-50/60 p-4 text-amber-900 dark:border-amber-400/40 dark:bg-amber-500/10 dark:text-amber-100`}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold">
                  Cálculo &amp; Comisiones está en modo manual
                </p>
                <p className="text-sm opacity-80">
                  Los importes de impuestos y comisiones se completan
                  manualmente. Revisá la configuración de reservas si querés
                  activar el cálculo automático para esta agencia.
                </p>
              </div>
              <Link href="/bookings/config" className={PRIMARY_BTN}>
                Ir a configuración
              </Link>
            </div>
          </div>
        )}

        {/* Toolbar */}
        <div className="mb-6 flex flex-wrap items-center gap-4">
          <div
            style={origin === "groups" ? { display: "none" } : undefined}
            className="flex items-center gap-1 rounded-3xl border border-white/30 bg-white/10 p-1 dark:border-white/10"
          >
            <button
              onClick={() => setViewMode("booking")}
              className={`${ICON_BTN} px-3 py-1 ${viewMode === "booking" ? "ring-1 ring-sky-400/60" : "opacity-80"}`}
            >
              Reservas
            </button>
            <button
              onClick={() => setViewMode("service")}
              className={`${ICON_BTN} px-3 py-1 ${viewMode === "service" ? "ring-1 ring-sky-400/60" : "opacity-80"}`}
            >
              Servicios
            </button>
          </div>

          <div className="hidden h-5 w-px bg-sky-950/30 dark:bg-white/30 sm:block" />

          <button
            onClick={() => setFiltersOpen((v) => !v)}
            className={ICON_BTN}
          >
            {filtersOpen
              ? "Ocultar filtros"
              : activeFilterCount > 0
                ? `Mostrar filtros (${activeFilterCount})`
                : "Mostrar filtros"}
          </button>

          <div className="hidden h-5 w-px bg-sky-950/30 dark:bg-white/30 sm:block" />

          <button
            style={origin === "groups" ? { display: "none" } : undefined}
            onClick={() => setPickerOpen(true)}
            className={ICON_BTN}
          >
            Columnas
          </button>

          <div className="hidden h-5 w-px bg-sky-950/30 dark:bg-white/30 sm:block" />

          <div
            style={origin === "groups" ? { display: "none" } : undefined}
            className="flex items-center gap-1"
          >
            <button
              onClick={() => setDensity("comfortable")}
              className={`${ICON_BTN} ${density === "comfortable" ? "ring-1 ring-sky-400/60" : ""}`}
              title="Densidad cómoda"
            >
              Cómoda
            </button>
            <button
              onClick={() => setDensity("compact")}
              className={`${ICON_BTN} ${density === "compact" ? "ring-1 ring-sky-400/60" : ""}`}
              title="Densidad compacta"
            >
              Compacta
            </button>
          </div>

          <div className="hidden h-5 w-px bg-sky-950/30 dark:bg-white/30 sm:block" />

          {origin !== "groups" ? (
            <ExportSheetButton
              onClick={downloadCSV}
              label={origin === "all" ? "Exportar habituales" : undefined}
              loading={exportingCsv}
              disabled={exportingCsv}
            />
          ) : null}
          {activeFilterCount > 0 && (
            <button onClick={clearFilters} className={ICON_BTN}>
              Limpiar filtros
            </button>
          )}
        </div>

        {activeFilterCount > 0 && (
          <div className="mb-6 flex flex-wrap items-center gap-2 text-xs">
            {activeFilters.map((chip) => (
              <span
                key={chip.key}
                className={`${CHIP} border-sky-200/60 bg-sky-50/60 text-sky-900 dark:border-white/20 dark:bg-white/5 dark:text-white`}
              >
                {chip.label}
              </span>
            ))}
          </div>
        )}

        {/* Filtros */}
        {filtersOpen && (
          <div className={`${GLASS} mb-8 p-4`}>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              {/* q */}
              <div className="md:col-span-4">
                <Label>Buscar</Label>
                <Input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Reserva, titular, detalles..."
                />
              </div>

              {/* vendedor */}
              <div className="md:col-span-3">
                <Label>Vendedor</Label>
                <select
                  value={ownerId}
                  onChange={(e) => setOwnerId(Number(e.target.value))}
                  disabled={!canPickOwner}
                  className="w-full cursor-pointer appearance-none rounded-3xl border border-white/30 bg-white/10 px-3 py-2 outline-none backdrop-blur dark:border-white/10 dark:bg-white/10"
                >
                  {!isVendor && <option value={0}>Todos</option>}
                  {isVendor && currentUserId && (
                    <option value={currentUserId}>Mis reservas</option>
                  )}
                  {(!isVendor || canPickOwner) &&
                    ownerOptions.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                </select>
              </div>

              {/* Estados */}
              <div className="md:col-span-5">
                <Label>Estados</Label>
                <div className="flex flex-wrap gap-2">
                  {CLIENT_STATUSES.map((st) => (
                    <button
                      key={`c-${st}`}
                      onClick={() =>
                        setClientStatusArr((arr) =>
                          arr.includes(st)
                            ? arr.filter((x) => x !== st)
                            : [...arr, st],
                        )
                      }
                      className={`${CHIP} ${clientStatusArr.includes(st) ? "ring-1 ring-sky-400/50" : ""}`}
                    >
                      Estado pax: {st}
                    </button>
                  ))}
                  {OPERATOR_STATUSES.map((st) => (
                    <button
                      key={`o-${st}`}
                      onClick={() =>
                        setOperatorStatusArr((arr) =>
                          arr.includes(st)
                            ? arr.filter((x) => x !== st)
                            : [...arr, st],
                        )
                      }
                      className={`${CHIP} ${operatorStatusArr.includes(st) ? "ring-1 ring-sky-400/50" : ""}`}
                    >
                      Estado operador: {st}
                    </button>
                  ))}
                </div>
              </div>

              {/* Modo de fecha */}
              <div className="md:col-span-3">
                <Label>Filtrar por</Label>
                <div className="flex gap-2">
                  <button
                    onClick={() => setDateMode("travel")}
                    className={`${CHIP} ${dateMode === "travel" ? "ring-1 ring-sky-400/50" : ""}`}
                  >
                    Viaje
                  </button>
                  <button
                    onClick={() => setDateMode("creation")}
                    className={`${CHIP} ${dateMode === "creation" ? "ring-1 ring-sky-400/50" : ""}`}
                  >
                    Creación
                  </button>
                </div>
              </div>

              {/* Fechas */}
              <div className="flex gap-3 md:col-span-4">
                <div className="flex-1">
                  <Label>Desde</Label>
                  <Input
                    type="date"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </div>
                <div className="flex-1">
                  <Label>Hasta</Label>
                  <Input
                    type="date"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </div>
              </div>

              {/* Acciones */}
              <div className="flex flex-wrap items-end justify-end gap-2 md:col-span-12">
                <button onClick={clearFilters} className={ICON_BTN}>
                  Limpiar
                </button>
                <button
                  onClick={handleSearch}
                  disabled={loading}
                  className={`${PRIMARY_BTN} disabled:opacity-50`}
                >
                  {loading ? <Spinner /> : "Aplicar"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tabla */}
        <div
          style={origin === "groups" ? { display: "none" } : undefined}
          className={`${GLASS} mb-8 overflow-x-auto`}
        >
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-white/40 backdrop-blur dark:bg-zinc-900/40">
              <tr className="text-zinc-700 dark:text-zinc-200">
                {visibleCols.map((c) => {
                  const sortable = true;
                  const active = sortKey === (c.key as SortKey);
                  return (
                    <th
                      key={c.key}
                      className={`cursor-pointer select-none px-4 ${rowPad} text-center font-medium decoration-transparent hover:underline hover:decoration-sky-600`}
                      onClick={() => setSort(c.key as SortKey)}
                      title="Ordenar"
                    >
                      <span className="inline-flex items-center gap-1">
                        {c.label}
                        {sortable && (
                          <span className="inline-block text-xs opacity-70">
                            {active ? (sortDir === "asc" ? "▲" : "▼") : ""}
                          </span>
                        )}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="h-96 overflow-scroll">
              {sortedRows.map((b, idx) => (
                <tr
                  key={b._rowKey}
                  className={`border-t border-white/20 transition hover:bg-white/10 dark:border-white/10 ${
                    idx % 2 === 1 ? "bg-white/5 dark:bg-white/5" : ""
                  }`}
                >
                  {visibleCols.map((col) => {
                    switch (col.key) {
                      case "id_booking": {
                        const bookingNumber =
                          b.agency_booking_id ?? b.id_booking;
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            <Link
                              href={`/bookings/services/${b.public_id ?? b.id_booking}`}
                              target="_blank"
                              className="underline decoration-transparent hover:decoration-sky-600"
                            >
                              {bookingNumber}
                            </Link>
                            {b._salePending &&
                              !visibleCurrent.includes("sale_total") && (
                                <span className="block text-xs font-medium">
                                  Total sin cargar
                                </span>
                              )}
                          </td>
                        );
                      }
                      case "titular":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {b._titularFull || "—"}
                          </td>
                        );
                      case "owner":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {b._ownerFull || "—"}
                          </td>
                        );
                      case "clientStatus":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            <StatusBadge type="client" value={b.clientStatus} />
                          </td>
                        );
                      case "operatorStatus":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            <StatusBadge type="op" value={b.operatorStatus} />
                          </td>
                        );
                      case "creation_date":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {formatDateAR(b.creation_date)}
                          </td>
                        );
                      case "travel":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {b._travelLabel}
                          </td>
                        );
                      case "service_type":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {isServiceRow(b) ? b._serviceType : "—"}
                          </td>
                        );
                      case "service_description":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {isServiceRow(b) ? (
                              <span>
                                {b._serviceDescription}
                                {(b._serviceAgencyId || b._serviceId) && (
                                  <span className="ml-1 opacity-60">
                                    N° {b._serviceAgencyId ?? b._serviceId}
                                  </span>
                                )}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                        );
                      case "service_reference":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {isServiceRow(b) ? b._serviceReference : "—"}
                          </td>
                        );
                      case "service_operator":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {isServiceRow(b) ? b._serviceOperator : "—"}
                          </td>
                        );
                      case "service_travel":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {isServiceRow(b) ? b._serviceTravelLabel : "—"}
                          </td>
                        );
                      case "sale_total":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {b._salePending ? "Total sin cargar" : b._saleLabel}
                          </td>
                        );
                      case "cost_total":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {formatCurrencyTotals(b._cost)}
                          </td>
                        );
                      case "paid_total":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {b._paidLabel}
                          </td>
                        );
                      case "debt_total":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {b._debtLabel}
                            {b._salePending && (
                              <span className="block text-xs font-medium">
                                A conciliar
                              </span>
                            )}
                          </td>
                        );
                      case "operator_paid":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {formatCurrencyTotals(b._operatorPaid)}
                          </td>
                        );
                      case "unpaid_cost":
                      case "scheduled":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {formatCurrencyTotals(
                              col.key === "scheduled"
                                ? b._scheduled
                                : b._unpaidCost,
                            )}
                          </td>
                        );
                      case "operator_debt":
                        return (
                          <td
                            key={col.key}
                            className={`px-4 ${rowPad} text-center`}
                          >
                            {b._operatorDebtLabel}
                          </td>
                        );
                      case "tax_iva21":
                        return renderTaxCell(b, "iva21", col.key, rowPad);
                      case "tax_iva105":
                        return renderTaxCell(b, "iva105", col.key, rowPad);
                      case "tax_iva21_comm":
                        return renderTaxCell(b, "iva21Comm", col.key, rowPad);
                      case "tax_iva105_comm":
                        return renderTaxCell(b, "iva105Comm", col.key, rowPad);
                      case "tax_base21":
                        return renderTaxCell(b, "base21", col.key, rowPad);
                      case "tax_base105":
                        return renderTaxCell(b, "base105", col.key, rowPad);
                      case "tax_exento":
                        return renderTaxCell(b, "exento", col.key, rowPad);
                      case "tax_otros":
                        return renderTaxCell(b, "otros", col.key, rowPad);
                      case "tax_noComp":
                        return renderTaxCell(b, "noComp", col.key, rowPad);
                      case "tax_transf":
                        return renderTaxCell(b, "transf", col.key, rowPad);
                      case "tax_cardBase":
                        return renderTaxCell(b, "cardIntBase", col.key, rowPad);
                      case "tax_cardIVA":
                        return renderTaxCell(b, "cardIntIVA", col.key, rowPad);
                      case "tax_commNoVAT":
                        return renderTaxCell(b, "commSinIVA", col.key, rowPad);
                      case "tax_commNet":
                        return renderTaxCell(b, "commNet", col.key, rowPad);
                      case "tax_commWithVAT":
                        return renderTaxCell(b, "commWithVAT", col.key, rowPad);
                      case "tax_total":
                        return renderTaxCell(b, "total", col.key, rowPad);
                    }
                  })}
                </tr>
              ))}

              {loading && sortedRows.length === 0 && (
                <tr>
                  <td
                    colSpan={visibleCols.length}
                    className="px-4 py-10 text-center"
                  >
                    <Spinner />
                  </td>
                </tr>
              )}

              {!loading && sortedRows.length === 0 && pageInit && (
                <tr>
                  <td
                    colSpan={visibleCols.length}
                    className="px-4 py-10 text-center opacity-70"
                  >
                    No hay resultados. Ajustá los filtros y probá de nuevo.
                  </td>
                </tr>
              )}
            </tbody>

            {/* Totales de lo visible por columna numérica */}
            {sortedRows.length > 0 && (
              <tfoot className="border-t border-white/20 bg-white/10 backdrop-blur dark:border-white/10">
                <tr>
                  {visibleCols.map((col, idx) => {
                    if (idx === 0) {
                      return (
                        <td
                          key={col.key}
                          className={`px-4 ${rowPad} text-left font-medium`}
                        >
                          Totales (cargado/visible)
                        </td>
                      );
                    }

                    if (!isNumericColumnKey(col.key)) {
                      return <td key={col.key} className={`px-4 ${rowPad}`} />;
                    }

                    const totals = totalsByColumn.get(col.key);
                    return (
                      <td
                        key={col.key}
                        className={`px-4 ${rowPad} text-center font-medium`}
                      >
                        {formatCurrencyTotals(totals || { ARS: 0, USD: 0 })}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>

          <div className="flex w-full items-center justify-between border-t border-white/30 bg-white/10 px-3 py-2 text-xs backdrop-blur dark:border-white/10 dark:bg-white/10">
            <div className="opacity-70">
              {sortedRows.length} filas (de {loadedRowsForMode} cargadas)
            </div>
            <button
              onClick={() => fetchPage(false)}
              disabled={loading || cursor === null}
              className={`${ICON_BTN} disabled:opacity-50`}
            >
              {cursor === null
                ? "No hay más"
                : loading
                  ? "Cargando..."
                  : "Cargar más"}
            </button>
          </div>
        </div>

        {origin !== "groups" ? (
          <DetailedBalancesPanel token={token || undefined} />
        ) : null}

        {/* Modal de columnas */}
        <ColumnPickerModal
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          sections={pickerSections.map((section) => ({
            id: section.id,
            title: section.title,
            items: section.keys
              .map((key) => columnsForMode.find((col) => col.key === key))
              .filter((col): col is ColumnDef => Boolean(col))
              .map((col) => ({
                key: col.key,
                label: col.label,
                locked: col.always,
              })),
          }))}
          visibleKeys={visibleCurrent}
          onToggle={toggleCol}
          onSectionVisibility={setSectionVisibility}
        />

        <ToastContainer position="bottom-right" />
      </div>
    </ProtectedRoute>
  );
}

/* ================= Column Picker ================= */
function ColumnPickerModal({
  open,
  onClose,
  sections,
  visibleKeys,
  onToggle,
  onSectionVisibility,
}: {
  open: boolean;
  onClose: () => void;
  sections: {
    id: string;
    title: string;
    items: { key: VisibleKey; label: string; locked?: boolean }[];
  }[];
  visibleKeys: VisibleKey[];
  onToggle: (k: VisibleKey) => void;
  onSectionVisibility: (keys: VisibleKey[], shouldShow: boolean) => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[100]">
      <div
        className="absolute inset-0 bg-black/10 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        className={`${GLASS} absolute left-1/2 top-1/2 w-[min(92vw,640px)] -translate-x-1/2 -translate-y-1/2 p-5`}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-semibold">Columnas visibles</h3>
          <button onClick={onClose} className={ICON_BTN}>
            ✕
          </button>
        </div>

        <div className="max-h-80 space-y-3 overflow-auto pr-1">
          {sections.map((section) => (
            <div
              key={section.id}
              className="rounded-2xl border border-white/20 bg-white/5 p-3 dark:border-white/10 dark:bg-white/5"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">{section.title}</p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onSectionVisibility(
                        section.items.map((item) => item.key),
                        true,
                      )
                    }
                    className={ICON_BTN}
                  >
                    Mostrar sección
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSectionVisibility(
                        section.items.map((item) => item.key),
                        false,
                      )
                    }
                    className={ICON_BTN}
                  >
                    Ocultar sección
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {section.items.map((it) => (
                  <label
                    key={it.key}
                    className={`flex cursor-pointer items-center justify-between rounded-3xl px-2 py-1 text-sm ${it.locked ? "opacity-60" : "hover:bg-white/10 dark:hover:bg-zinc-800/50"}`}
                  >
                    <span>{it.label}</span>
                    <input
                      type="checkbox"
                      checked={visibleKeys.includes(it.key)}
                      onChange={() => !it.locked && onToggle(it.key)}
                      disabled={it.locked}
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 flex justify-end">
          <button onClick={onClose} className={PRIMARY_BTN}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================= UI atoms ================= */
function ChipKPI({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className={CHIP}>
      <span className="opacity-70">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

function StatusBadge({
  type,
  value,
}: {
  type: "client" | "op";
  value: string;
}) {
  const map: Record<string, string> = {
    pendiente: "bg-amber-500/20 text-amber-900 dark:text-amber-200",
    pago: "bg-emerald-500/20 text-emerald-900 dark:text-emerald-200",
    facturado: "bg-sky-500/20 text-sky-900 dark:text-sky-200",
  };
  const key = (value || "").toLowerCase();
  const cls = map[key] || "bg-zinc-500/20 text-zinc-800 dark:text-zinc-200";
  return (
    <span
      className={`${BADGE} ${cls}`}
      title={`${type === "client" ? "Estado pax" : "Estado operador"}: ${value}`}
    >
      {value || "—"}
    </span>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <label className="mb-1 block text-xs opacity-70">{children}</label>;
}

function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`block w-full min-w-fit appearance-none rounded-2xl border border-sky-200 bg-white/50 px-4 py-2 shadow-sm shadow-sky-950/10 outline-none backdrop-blur placeholder:opacity-60 dark:border-sky-200/60 dark:bg-sky-100/10 ${props.className || ""}`}
    />
  );
}
