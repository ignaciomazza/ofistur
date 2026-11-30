// src/app/invoices/page.tsx
"use client";

import React, { Suspense, useState, useCallback, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import ProtectedRoute from "@/components/ProtectedRoute";
import { useAuth } from "@/context/AuthContext";
import Spinner from "@/components/Spinner";
import { toast, ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import Link from "next/link";
import { authFetch } from "@/utils/authFetch";
import { displayInvoiceNumber } from "@/utils/invoiceNumbers";
import { formatDateOnlyInBuenosAires, isDateKey } from "@/lib/buenosAiresDate";
import { normalizeCurrencyCode } from "@/lib/groups/currency";
import { parseAmountInput } from "@/utils/receipts/receiptForm";
import { getInvoiceCae } from "@/utils/invoiceFiscalAuthorization";
import {
  downloadCsvFile,
  formatCsvNumber,
  toCsvHeaderRow,
  toCsvRow,
} from "@/utils/csv";
import ExportSheetButton from "@/components/ui/ExportSheetButton";
import OperationOriginSelect from "@/components/finance/OperationOriginSelect";
import {
  operationOriginLabel,
  type OperationOrigin,
} from "@/lib/operationOrigin";

interface Invoice {
  id_invoice: number;
  public_id?: string | null;
  invoice_number: string;
  total_amount: number;
  currency: string; // "ARS" | "USD" | "PES" (normalizamos abajo)
  type: string; // "Factura A" | "Factura B" | ...
  travel_group_id?: number | null;
  travelGroup?: {
    id_travel_group: number;
    agency_travel_group_id: number | null;
    name: string;
  } | null;
  booking: {
    id_booking: number;
    agency_booking_id?: number | null;
    public_id?: string | null;
    titular: {
      first_name: string;
      last_name: string;
      company_name?: string;
      address?: string;
      locality?: string;
      postal_code?: string;
      commercial_address?: string;
    };
  } | null;
  payloadAfip: {
    voucherData: {
      CbteFch: number | string;
      CAE?: string | number;
      Resultado?: string;
      ImpNeto: number;
      ImpIVA: number;
      Iva: Array<{ Id: number; BaseImp: number; Importe: number }>;
      MonCotiz?: number;
      qrBase64?: string;
    };
  };
  client?: {
    address?: string;
    locality?: string;
    postal_code?: string;
  };
}

/** Forma real que devuelve la API de /api/invoices */
interface ApiInvoice extends Omit<Invoice, "payloadAfip"> {
  client_id?: number;
  recipient?: string;
  payloadAfip: Invoice["payloadAfip"] | null;
}

interface InvoiceRow extends Invoice {
  isCredit?: boolean;
  client_id: number;
  recipient?: string;
  address?: string;
  locality?: string;
  postal_code?: string;
}

interface RawCreditNote {
  id_credit_note: number;
  public_id?: string | null;
  credit_number: string;
  total_amount: number;
  currency: string; // "ARS" | "USD" | "PES"
  type: string; // "Nota de crédito A" | ...
  recipient?: string;
  payloadAfip: Invoice["payloadAfip"]["voucherData"];
  invoice: {
    travel_group_id?: number | null;
    travelGroup?: Invoice["travelGroup"];
    client_id: number;
    booking: Invoice["booking"];
    client?: {
      address?: string;
      locality?: string;
      postal_code?: string;
    };
  };
}

type InvoicesAPI = {
  success?: boolean;
  message?: string;
  invoices: ApiInvoice[];
};

type CreditsAPI = {
  success?: boolean;
  message?: string;
  creditNotes: RawCreditNote[];
};

const SEARCH_FIELD_CLASS =
  "rounded-2xl border border-white/10 bg-white/10 px-4 py-2 text-sky-950 shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-white";

function fiscalDateKey(value: number | string): string {
  const raw = String(value);
  return /^\d{8}$/.test(raw)
    ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
    : raw;
}

function normalizeRecipient(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ");
}

function parseFiscalAmount(value: string): number | null {
  // Importe entero o con hasta dos decimales, con miles al estilo es-AR.
  if (
    !/^-?(?:(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?|\d+\.\d{1,2})$/.test(value)
  ) {
    return null;
  }
  const amount = parseAmountInput(value);
  if (amount === null) return null;
  const cents = Math.round(amount * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function formatFiscalTotal(invoice: Invoice): string {
  if (!Number.isFinite(invoice.total_amount)) return "—";
  const total = invoice.total_amount.toLocaleString("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return invoice.currency ? `${total} ${invoice.currency}` : total;
}

export default function InvoicesPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <InvoicesSearchRoute />
    </Suspense>
  );
}

function InvoicesSearchRoute() {
  const params = useSearchParams();
  return <InvoicesSearch key={params?.toString()} params={params} />;
}

function InvoicesSearch({
  params,
}: {
  params: Pick<URLSearchParams, "get"> | null;
}) {
  const { token } = useAuth();
  const historicSearch = params?.get("buscar") === "historico";
  const groupSearch = params?.get("buscar") === "grupal";
  const fiscalSearch = historicSearch || groupSearch;
  const historicGroup = historicSearch ? params?.get("group") : null;
  const historicPassenger = historicSearch ? params?.get("passenger") : null;
  const historicRecord = historicSearch ? params?.get("record") : null;
  const exactGroupId = groupSearch ? Number(params?.get("group")) : 0;
  const groupLabel = groupSearch
    ? Number(params?.get("number")) || exactGroupId
    : 0;
  const initialDate = (param: "from" | "to") => {
    const value = params?.get(param) ?? "";
    return fiscalSearch && isDateKey(value) ? value : "";
  };
  const [from, setFrom] = useState(() => initialDate("from"));
  const [to, setTo] = useState(() => initialDate("to"));
  const [origin, setOrigin] = useState<OperationOrigin>(
    groupSearch ? "groups" : historicSearch ? "all" : "standard",
  );
  const showCae = fiscalSearch || origin !== "standard";
  const [groupNumber, setGroupNumber] = useState("");
  const [currency, setCurrency] = useState(() => {
    const code = fiscalSearch ? params?.get("currency") : null;
    return code === "ARS" || code === "USD" ? code : "";
  });
  const [amount, setAmount] = useState(() => {
    const value = fiscalSearch ? (params?.get("amount") ?? "") : "";
    return /^-?\d+\.\d{2}$/.test(value) ? value.replace(".", ",") : "";
  });
  const [recipient, setRecipient] = useState("");
  const [data, setData] = useState<InvoiceRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [csvLoading, setCsvLoading] = useState(false);
  const [searchCompleted, setSearchCompleted] = useState(false);
  const [loadingRecipient, setLoadingRecipient] = useState(
    Boolean(historicGroup && historicPassenger && historicRecord),
  );

  useEffect(() => {
    if (!historicGroup || !historicPassenger || !historicRecord || !token)
      return;
    const controller = new AbortController();
    const query = new URLSearchParams({ passengerId: historicPassenger });
    void (async () => {
      try {
        const response = await authFetch(
          `/api/groups/${encodeURIComponent(historicGroup)}/finance/invoices?${query}`,
          { cache: "no-store", signal: controller.signal },
          token,
        );
        if (!response.ok) return;
        const body: {
          invoices?: Array<{
            id_invoice: number;
            is_internal: boolean;
            recipient?: string;
          }>;
        } = await response.json();
        const record = body.invoices?.find(
          (invoice) =>
            invoice.is_internal &&
            invoice.id_invoice === -Number(historicRecord),
        );
        if (
          !controller.signal.aborted &&
          typeof record?.recipient === "string"
        ) {
          setRecipient(record.recipient);
        }
      } catch {
        // The editable recipient filter remains available if prefill fails.
      } finally {
        if (!controller.signal.aborted) setLoadingRecipient(false);
      }
    })();
    return () => controller.abort();
  }, [historicGroup, historicPassenger, historicRecord, token]);

  const clearFiscalResults = () => {
    if (!fiscalSearch) return;
    setData([]);
    setSearchCompleted(false);
  };

  const fmt = useCallback((v?: number, curr?: string) => {
    const currency =
      curr === "DOL" ? "USD" : curr === "PES" ? "ARS" : curr || "ARS";
    return new Intl.NumberFormat("es-AR", {
      style: "currency",
      currency,
    }).format(v ?? 0);
  }, []);

  const getClientName = (inv: InvoiceRow) =>
    inv.recipient ??
    (inv.booking
      ? `${inv.booking.titular.first_name} ${inv.booking.titular.last_name}`
      : "");

  const getAddress = (inv: InvoiceRow) => {
    const clientPart = [inv.address, inv.locality, inv.postal_code]
      .filter(Boolean)
      .join(", ");
    if (clientPart) return clientPart;

    if (inv.isCredit) return "";

    const t = inv.booking?.titular;
    if (!t) return "";
    const parts: string[] = [];
    if (inv.type === "Factura A" && t.commercial_address) {
      parts.push(t.commercial_address);
    } else if (t.address) {
      parts.push(t.address);
    }
    const loc = [t.locality, t.postal_code].filter(Boolean).join(" ");
    if (loc) parts.push(loc);
    return parts.join(", ");
  };

  const getCbteDate = (inv: Invoice) =>
    formatDateOnlyInBuenosAires(
      fiscalDateKey(inv.payloadAfip.voucherData.CbteFch),
    );

  const getTaxBreakdown = (inv: Invoice) => {
    const ivaArr = inv.payloadAfip.voucherData.Iva || [];
    let base21 = 0,
      base105 = 0,
      baseEx = 0;
    ivaArr.forEach(({ Id, BaseImp, Importe }) => {
      if (Id === 5)
        base21 += BaseImp + Importe; // 21%
      else if (Id === 4)
        base105 += BaseImp + Importe; // 10.5%
      else baseEx += BaseImp; // exento/otros
    });
    return {
      base21,
      base105,
      baseEx,
      neto: inv.payloadAfip.voucherData.ImpNeto,
      iva: inv.payloadAfip.voucherData.ImpIVA,
    };
  };

  const fetchInvoices = useCallback(async () => {
    if (!from || !to) {
      toast.error("Por favor completá ambas fechas");
      return;
    }
    if (from > to) {
      toast.error("La fecha Desde debe ser anterior o igual a Hasta.");
      return;
    }
    const groupFilter = origin === "groups" ? groupNumber.trim() : "";
    if (groupFilter && !/^[1-9]\d*$/.test(groupFilter)) {
      toast.error("Ingresá un número de grupal válido.");
      return;
    }
    if (
      groupSearch &&
      (!Number.isSafeInteger(exactGroupId) || exactGroupId <= 0)
    ) {
      toast.error("Abrí la búsqueda desde una grupal válida.");
      return;
    }
    const amountFilter = amount.trim();
    const amountInCents =
      fiscalSearch && amountFilter ? parseFiscalAmount(amountFilter) : null;
    if (fiscalSearch && amountFilter && amountInCents === null) {
      toast.error("Ingresá un importe válido con hasta dos decimales.");
      return;
    }
    const recipientFilter = normalizeRecipient(recipient);
    if (fiscalSearch) {
      setData([]);
      setSearchCompleted(false);
    }
    setLoading(true);

    try {
      const invoiceParams = new URLSearchParams({ from, to, origin });
      if (fiscalSearch) invoiceParams.set("fiscal", "1");
      const [r1, r2] = await Promise.all([
        authFetch(
          `/api/invoices?${invoiceParams}`,
          { cache: "no-store" },
          token || undefined,
        ),
        fiscalSearch
          ? null
          : authFetch(
              `/api/credit-notes?from=${from}&to=${to}&origin=${origin}`,
              { cache: "no-store" },
              token || undefined,
            ),
      ]);

      const j1: InvoicesAPI = await r1.json();
      const j2: CreditsAPI | null = r2 ? await r2.json() : null;

      if (!r1.ok || j1.success === false)
        throw new Error(j1.message || "Error al cargar facturas");
      if (j2 && (!r2?.ok || j2.success === false))
        throw new Error(j2.message || "Error al cargar notas de crédito");

      const invoicesArr: ApiInvoice[] = Array.isArray(j1.invoices)
        ? j1.invoices
        : [];
      const creditArr: RawCreditNote[] = Array.isArray(j2?.creditNotes)
        ? j2.creditNotes
        : [];

      // 1) Facturas
      const invs: InvoiceRow[] = invoicesArr.flatMap((inv) => {
        if (!inv.payloadAfip?.voucherData) return [];
        if (
          fiscalSearch &&
          (!isDateKey(fiscalDateKey(inv.payloadAfip.voucherData.CbteFch)) ||
            !getInvoiceCae(inv.payloadAfip) ||
            (currency &&
              (!inv.currency?.trim() ||
                normalizeCurrencyCode(inv.currency) !== currency)) ||
            (amountInCents !== null &&
              (!Number.isFinite(inv.total_amount) ||
                Math.round(inv.total_amount * 100) !== amountInCents)) ||
            (recipientFilter &&
              !normalizeRecipient(inv.recipient ?? "").includes(
                recipientFilter,
              )))
        )
          return [];
        return [
          {
            ...inv,
            payloadAfip: inv.payloadAfip,
            currency:
              fiscalSearch && inv.currency?.trim()
                ? normalizeCurrencyCode(inv.currency)
                : inv.currency === "PES"
                  ? "ARS"
                  : inv.currency,
            isCredit: false,
            public_id: inv.public_id ?? null,
            client_id: inv.client_id ?? 0,
            recipient: inv.recipient,
            address: inv.client?.address,
            locality: inv.client?.locality,
            postal_code: inv.client?.postal_code,
          },
        ];
      });

      // 2) Notas de crédito
      const crs: InvoiceRow[] = creditArr.map((cr) => ({
        id_invoice: cr.id_credit_note,
        public_id: cr.public_id ?? null,
        invoice_number: cr.credit_number,
        total_amount: cr.total_amount,
        currency: cr.currency === "PES" ? "ARS" : cr.currency,
        type: cr.type,
        booking: cr.invoice.booking,
        travel_group_id: cr.invoice.travel_group_id,
        travelGroup: cr.invoice.travelGroup,
        payloadAfip: { voucherData: cr.payloadAfip },
        isCredit: true,
        client_id: cr.invoice.client_id,
        recipient: cr.recipient,
        address: cr.invoice.client?.address,
        locality: cr.invoice.client?.locality,
        postal_code: cr.invoice.client?.postal_code,
      }));

      // 3) Ordenar por fecha + id
      const all = [...invs, ...crs]
        .filter((invoice) => {
          if (groupSearch) return invoice.travel_group_id === exactGroupId;
          if (!groupFilter) return true;
          const group = invoice.travelGroup;
          return (
            group &&
            String(group.agency_travel_group_id ?? group.id_travel_group) ===
              groupFilter
          );
        })
        .sort((a, b) => {
          const fa = fiscalDateKey(a.payloadAfip.voucherData.CbteFch);
          const fb = fiscalDateKey(b.payloadAfip.voucherData.CbteFch);
          return fa.localeCompare(fb) || a.id_invoice - b.id_invoice;
        });

      setData(all);
      if (fiscalSearch) setSearchCompleted(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error al cargar datos";
      console.error("fetchInvoices error:", err);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [
    from,
    to,
    token,
    origin,
    fiscalSearch,
    currency,
    amount,
    recipient,
    groupNumber,
    groupSearch,
    exactGroupId,
  ]);

  const downloadCSV = () => {
    if (csvLoading) return;
    setCsvLoading(true);
    try {
      const header = [
        "Factura",
        "Tipo de factura",
        "Fecha",
        "Pax",
        "Dirección",
        "Localidad",
        "Código Postal",
        "Moneda",
        "Base21",
        "Base10.5",
        "Exento",
        "Neto",
        "IVA",
        "Cotización",
        "Total",
        ...(origin !== "standard" ? ["Origen"] : []),
      ];

      const rows = data.map((inv) => {
        const { base21, base105, baseEx, neto, iva } = getTaxBreakdown(inv);
        const direccion = inv.address ?? "";
        const localidad = inv.locality ?? "";
        const codigoPostal = inv.postal_code ?? "";
        const tipo = inv.isCredit
          ? `Nota de crédito ${inv.type.slice(-1)}`
          : inv.type;
        const moneda = inv.currency === "DOL" ? "USD" : inv.currency || "ARS";
        const cotizacion =
          moneda === "USD"
            ? formatCsvNumber(
                inv.payloadAfip.voucherData.MonCotiz ?? undefined,
                {
                  minimumFractionDigits: 0,
                  maximumFractionDigits: 6,
                },
              )
            : "";

        return toCsvRow([
          { value: displayInvoiceNumber(inv.invoice_number) },
          { value: tipo },
          { value: getCbteDate(inv) },
          { value: getClientName(inv) },
          { value: direccion },
          { value: localidad },
          { value: codigoPostal },
          { value: moneda },
          { value: formatCsvNumber(base21), numeric: true },
          { value: formatCsvNumber(base105), numeric: true },
          { value: formatCsvNumber(baseEx), numeric: true },
          { value: formatCsvNumber(neto), numeric: true },
          { value: formatCsvNumber(iva), numeric: true },
          { value: cotizacion, numeric: cotizacion !== "" },
          { value: formatCsvNumber(inv.total_amount), numeric: true },
          ...(origin !== "standard"
            ? [
                {
                  value: operationOriginLabel(
                    inv.travel_group_id ? "groups" : "standard",
                  ),
                },
              ]
            : []),
        ]);
      });

      const csvContent = [toCsvHeaderRow(header), ...rows].join("\r\n");
      downloadCsvFile(csvContent, `facturas_${from}_${to}.csv`);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Error al descargar planilla";
      toast.error(msg);
    } finally {
      setCsvLoading(false);
    }
  };

  return (
    <ProtectedRoute>
      <div className="text-sky-950 dark:text-white">
        <h1 className="mb-6 text-2xl font-semibold">
          {groupSearch
            ? `Facturas de la grupal ${groupLabel || "seleccionada"}`
            : historicSearch
              ? "Buscar comprobante fiscal"
              : "Facturas por Fecha"}
        </h1>
        {historicSearch && (
          <p className="mb-4 max-w-3xl text-sm">
            Usá los datos del registro interno como punto de partida. Podés
            editar o quitar el receptor, la moneda y el importe, o ampliar las
            fechas. Los resultados son coincidencias de búsqueda. Verificá el
            receptor, el tipo, el número y el CAE en el PDF antes de usarlo.
          </p>
        )}
        {groupSearch && (
          <p className="mb-4 text-sm">
            Elegí un rango de fechas para ver las facturas con CAE de esta
            grupal.
          </p>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void fetchInvoices();
          }}
        >
          <fieldset
            disabled={loading || loadingRecipient}
            className="mb-6 flex w-full flex-wrap items-end gap-4"
          >
            {!groupSearch && (
              <OperationOriginSelect
                value={origin}
                onChange={(value) => {
                  setOrigin(value);
                  setData([]);
                  setSearchCompleted(false);
                }}
              />
            )}
            {!groupSearch && origin === "groups" && (
              <label className="flex flex-col gap-1 text-sm">
                Número de grupal
                <input
                  inputMode="numeric"
                  value={groupNumber}
                  onChange={(event) => {
                    setGroupNumber(event.target.value);
                    setData([]);
                    setSearchCompleted(false);
                  }}
                  className={`${SEARCH_FIELD_CLASS} w-36`}
                />
              </label>
            )}
            <label className="flex flex-col gap-1 text-sm">
              Desde
              <input
                type="date"
                value={from}
                onChange={(event) => {
                  setFrom(event.target.value);
                  clearFiscalResults();
                }}
                className={SEARCH_FIELD_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Hasta
              <input
                type="date"
                value={to}
                onChange={(event) => {
                  setTo(event.target.value);
                  clearFiscalResults();
                }}
                className={SEARCH_FIELD_CLASS}
              />
            </label>
            {historicSearch && (
              <>
                <label className="flex flex-col gap-1 text-sm">
                  Receptor
                  <input
                    type="search"
                    value={recipient}
                    placeholder={loadingRecipient ? "Cargando…" : undefined}
                    onChange={(event) => {
                      setRecipient(event.target.value);
                      clearFiscalResults();
                    }}
                    className={SEARCH_FIELD_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Moneda
                  <select
                    value={currency}
                    onChange={(event) => {
                      setCurrency(event.target.value);
                      clearFiscalResults();
                    }}
                    className={`${SEARCH_FIELD_CLASS} dark:bg-sky-950`}
                  >
                    <option value="">Todas</option>
                    <option value="ARS">ARS</option>
                    <option value="USD">USD</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Importe total
                  <input
                    inputMode="decimal"
                    value={amount}
                    onChange={(event) => {
                      setAmount(event.target.value);
                      clearFiscalResults();
                    }}
                    className={`${SEARCH_FIELD_CLASS} w-36`}
                  />
                </label>
              </>
            )}
            <button
              type="submit"
              className="ml-auto h-fit w-32 rounded-full bg-sky-100 py-2 text-sky-950 shadow-sm shadow-sky-950/20 transition-transform hover:scale-95 active:scale-90 disabled:opacity-50 dark:bg-white/10 dark:text-white dark:backdrop-blur"
            >
              {loading ? (
                <Spinner />
              ) : (
                <div className="flex w-full items-center justify-center gap-2">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={1.5}
                    stroke="currentColor"
                    className="size-5"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z"
                    />
                  </svg>
                  <p>Buscar</p>
                </div>
              )}
            </button>
          </fieldset>
        </form>

        {fiscalSearch && searchCompleted && (
          <p role="status" className="mb-3 text-sm">
            {data.length === 0
              ? groupSearch
                ? "No encontramos facturas con CAE de esta grupal en el rango elegido."
                : "No encontramos facturas con CAE para estos filtros. Probá ampliar las fechas o quitar el receptor, la moneda o el importe."
              : data.length === 1
                ? "Encontramos 1 factura con CAE."
                : `Encontramos ${data.length} facturas con CAE.`}
          </p>
        )}

        {loading ? (
          <div className="flex h-40 items-center justify-center">
            <Spinner />
          </div>
        ) : (
          data.length > 0 && (
            <div className="w-full overflow-x-auto rounded-3xl border border-white/10 bg-white/10 text-sky-950 shadow-md shadow-sky-950/10 backdrop-blur dark:text-white">
              <table>
                <thead>
                  <tr className="text-sky-950 dark:text-white">
                    <th className="px-4 py-3 font-normal">Factura</th>
                    <th className="px-4 py-3 font-normal">
                      {fiscalSearch ? "Origen" : "Reserva"}
                    </th>
                    <th className="px-4 py-3 font-normal">Fecha</th>
                    <th className="px-4 py-3 font-normal">
                      {fiscalSearch ? "Receptor" : "Pax"}
                    </th>
                    {!fiscalSearch && (
                      <>
                        <th className="px-4 py-3 font-normal">Dirección</th>
                        <th className="px-4 py-3 font-normal">IVA</th>
                      </>
                    )}
                    <th className="px-4 py-3 font-normal">Total</th>
                    {showCae && <th className="px-4 py-3 font-normal">CAE</th>}
                    <th className="px-4 py-3 font-normal">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((inv) => {
                    const sourceHref = inv.travelGroup
                      ? `/groups/${inv.travelGroup.id_travel_group}?section=billing`
                      : inv.booking
                        ? `/bookings/services/${inv.booking.public_id ?? inv.booking.id_booking}`
                        : null;
                    const bookingNumber = inv.travelGroup
                      ? `Grupal ${inv.travelGroup.agency_travel_group_id ?? inv.travelGroup.id_travel_group}`
                      : (inv.booking?.agency_booking_id ??
                        inv.booking?.id_booking ??
                        "-");
                    return (
                      <tr
                        key={`${inv.isCredit ? "credit" : "invoice"}:${inv.id_invoice}`}
                        className="text-center"
                      >
                        <td className="border-t border-white/10 px-2 py-4 text-sm font-light text-sky-950 dark:text-white">
                          {inv.isCredit ? (
                            <span className="text-red-600">
                              NC {displayInvoiceNumber(inv.invoice_number)}
                            </span>
                          ) : showCae ? (
                            <>
                              <span className="block whitespace-nowrap">
                                {inv.type}
                              </span>
                              {displayInvoiceNumber(inv.invoice_number)}
                            </>
                          ) : (
                            displayInvoiceNumber(inv.invoice_number)
                          )}
                        </td>
                        <td className="border-t border-white/10 px-2 py-4 text-sm font-light text-sky-950 dark:text-white">
                          {sourceHref ? (
                            <Link
                              href={sourceHref}
                              target={"blank"}
                              className="m-auto flex w-fit items-center gap-1 text-sky-950/70 transition-colors hover:text-sky-950 dark:text-white/70 dark:hover:text-white"
                            >
                              {fiscalSearch && inv.booking
                                ? `Reserva ${bookingNumber}`
                                : bookingNumber}
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                fill="none"
                                viewBox="0 0 24 24"
                                strokeWidth={2}
                                stroke="currentColor"
                                className="size-4"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25"
                                />
                              </svg>
                            </Link>
                          ) : fiscalSearch ? (
                            "Sin reserva ni grupal"
                          ) : (
                            "-"
                          )}
                        </td>
                        <td className="border-t border-white/10 px-2 py-4 text-sm font-light text-sky-950 dark:text-white">
                          {getCbteDate(inv)}
                        </td>
                        <td className="border-t border-white/10 px-2 py-4 text-sm font-light text-sky-950 dark:text-white">
                          {fiscalSearch
                            ? inv.recipient || "—"
                            : getClientName(inv)}
                        </td>
                        {!fiscalSearch && (
                          <>
                            <td className="border-t border-white/10 px-2 py-4 text-sm font-light text-sky-950 dark:text-white">
                              {getAddress(inv)}
                            </td>
                            <td className="border-t border-white/10 px-2 py-4 text-sm font-light text-sky-950 dark:text-white">
                              {fmt(getTaxBreakdown(inv).iva, inv.currency)}
                            </td>
                          </>
                        )}
                        <td className="border-t border-white/10 px-2 py-4 text-sm font-light text-sky-950 dark:text-white">
                          {fiscalSearch
                            ? formatFiscalTotal(inv)
                            : fmt(inv.total_amount, inv.currency)}
                        </td>
                        {showCae && (
                          <td className="border-t border-white/10 px-2 py-4 text-sm font-light text-sky-950 dark:text-white">
                            {getInvoiceCae(inv.payloadAfip) || "—"}
                          </td>
                        )}
                        <td className="border-t border-white/10 px-2 py-4 text-sm font-light text-sky-950 dark:text-white">
                          <div className="flex items-center justify-center">
                            {inv.isCredit || getInvoiceCae(inv.payloadAfip) ? (
                              <a
                                href={
                                  inv.isCredit
                                    ? `/api/credit-notes/${inv.public_id ?? inv.id_invoice}/pdf`
                                    : `/api/invoices/${inv.public_id ?? inv.id_invoice}/pdf`
                                }
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Descargar PDF ${inv.type} ${displayInvoiceNumber(inv.invoice_number)}`}
                                className="w-fit rounded-full bg-sky-100 px-4 py-2 text-sky-950 shadow-md shadow-sky-950/10 transition-transform hover:scale-95 active:scale-90 dark:bg-white/10 dark:text-white dark:backdrop-blur"
                              >
                                {showCae ? (
                                  <span className="whitespace-nowrap">
                                    Descargar PDF
                                  </span>
                                ) : (
                                  <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    strokeWidth={1.5}
                                    stroke="currentColor"
                                    className="size-6"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3"
                                    />
                                  </svg>
                                )}
                              </a>
                            ) : (
                              <span className="text-sm">Sin CAE</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!fiscalSearch && (
                <div className="flex w-full justify-end border-t border-white/10 px-4 py-2">
                  <ExportSheetButton
                    onClick={downloadCSV}
                    loading={csvLoading}
                    disabled={csvLoading}
                  />
                </div>
              )}
            </div>
          )
        )}
        <ToastContainer position="bottom-right" />
      </div>
    </ProtectedRoute>
  );
}
