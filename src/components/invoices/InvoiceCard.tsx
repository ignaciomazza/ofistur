// src/components/invoices/InvoiceCard.tsx
"use client";
import { Invoice } from "@/types";
import { toast } from "react-toastify";
import Spinner from "@/components/Spinner";
import { authFetch } from "@/utils/authFetch";
import { displayInvoiceNumber } from "@/utils/invoiceNumbers";
import { getInvoiceCae } from "@/utils/invoiceFiscalAuthorization";
import { useEffect, useMemo, useState } from "react";
import { formatDateOnlyInBuenosAires } from "@/lib/buenosAiresDate";

/* ======================== Utils ======================== */
const normCurrency = (curr?: string) => {
  const c = (curr || "").toUpperCase();
  if (c === "USD" || c === "DOL" || c === "U$S") return "USD";
  return "ARS";
};

const fmtMoney = (v?: number, curr?: string) =>
  new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: normCurrency(curr),
  }).format(v ?? 0);

const fmtCbteDate = (raw: string | number | Date) => {
  if (raw instanceof Date) return formatDateOnlyInBuenosAires(raw);
  const s = String(raw);
  if (/^\d{8}$/.test(s)) {
    const y = s.slice(0, 4);
    const m = s.slice(4, 6);
    const d = s.slice(6, 8);
    return formatDateOnlyInBuenosAires(`${y}-${m}-${d}`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return formatDateOnlyInBuenosAires(s);
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : formatDateOnlyInBuenosAires(d);
};

const TipoChip: React.FC<{ tipo?: number }> = ({ tipo }) => {
  const label = tipo === 1 ? "A" : tipo === 6 ? "B" : (tipo ?? "-");
  return (
    <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-100 px-2.5 py-1 text-xs font-medium text-sky-900 dark:border-sky-800/40 dark:bg-sky-900/30 dark:text-sky-100">
      {`Factura ${label}`}
    </span>
  );
};

const CurrencyChip: React.FC<{ currency?: string }> = ({ currency }) => (
  <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-100 px-2.5 py-1 text-xs font-medium text-sky-900 dark:border-sky-800/40 dark:bg-sky-900/30 dark:text-sky-100">
    {normCurrency(currency) === "ARS" ? "Pesos" : "Dólares"}
  </span>
);

const cardActionTrackClass =
  "grid grid-cols-[20px_0fr] items-center gap-0 overflow-hidden transition-[grid-template-columns,gap] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/btn:grid-cols-[20px_1fr] group-hover/btn:gap-2 group-focus-visible/btn:grid-cols-[20px_1fr] group-focus-visible/btn:gap-2";

const cardActionTextClass =
  "min-w-0 translate-x-2 whitespace-nowrap text-sm opacity-0 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/btn:translate-x-0 group-hover/btn:opacity-100 group-focus-visible/btn:translate-x-0 group-focus-visible/btn:opacity-100";

const cardActionBtnBase =
  "group/btn rounded-full px-3 py-2 shadow-sm backdrop-blur-sm transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-95 active:scale-90 disabled:cursor-not-allowed disabled:opacity-60";

const cardActionBtnSky = `${cardActionBtnBase} border border-sky-500/35 bg-sky-500/5 text-sky-900 shadow-sky-950/15 hover:bg-sky-500/10 dark:text-sky-100`;

const cardActionBtnRose = `${cardActionBtnBase} border border-rose-500/40 bg-rose-500/5 text-rose-900 shadow-rose-950/15 hover:bg-rose-500/15 dark:text-rose-100`;

const cardActionBtnEmerald = `${cardActionBtnBase} border border-emerald-500/40 bg-emerald-500/5 text-emerald-900 shadow-emerald-950/15 hover:bg-emerald-500/15 dark:text-emerald-100`;

/* ======================== Card ======================== */
interface InvoiceCardProps {
  invoice: Invoice;
  token?: string | null;
  onInvoiceUpdated?: (invoice: Invoice) => void;
}

export default function InvoiceCard({
  invoice,
  token,
  onInvoiceUpdated,
}: InvoiceCardProps) {
  const [isEditingDesc, setIsEditingDesc] = useState(false);
  const [isSavingDesc, setIsSavingDesc] = useState(false);
  const [desc21Draft, setDesc21Draft] = useState("");
  const [desc10Draft, setDesc10Draft] = useState("");
  const [descNonDraft, setDescNonDraft] = useState("");
  const [localDescriptions, setLocalDescriptions] = useState<{
    description21?: string[];
    description10_5?: string[];
    descriptionNonComputable?: string[];
  } | null>(null);

  type VoucherMinimal = {
    CbteFch: number | string | Date;
    ImpNeto: number;
    ImpIVA: number;
    ImpTotConc?: number;
    ImpOpEx?: number;
    Iva: { Id: number; BaseImp: number; Importe: number }[];
    CbteTipo?: number;
    Resultado?: string;
  };
  const voucher = invoice.payloadAfip?.voucherData as unknown as
    | VoucherMinimal
    | undefined;
  const cae = invoice.is_internal ? "" : getInvoiceCae(invoice.payloadAfip);

  const payloadDescriptions = (invoice.payloadAfip ?? {}) as {
    description21?: string[];
    description10_5?: string[];
    descriptionNonComputable?: string[];
  };
  const activeDescriptions = localDescriptions ?? payloadDescriptions;
  const currentDesc21 = activeDescriptions.description21?.[0] ?? "";
  const currentDesc10 = activeDescriptions.description10_5?.[0] ?? "";
  const currentDescNon = activeDescriptions.descriptionNonComputable?.[0] ?? "";

  useEffect(() => {
    setLocalDescriptions(null);
  }, [invoice.id_invoice, invoice.payloadAfip]);

  const bases = useMemo(() => {
    const Iva = Array.isArray(voucher?.Iva) ? voucher.Iva : [];
    let base21 = 0,
      base105 = 0,
      exento = 0;
    Iva.forEach(({ Id, BaseImp, Importe }) => {
      if ((Id === 5 || Id === 4) && Math.abs(Number(Importe || 0)) <= 0.01) {
        exento += Number(BaseImp || 0);
        return;
      }
      if (Id === 5) base21 += BaseImp + Importe;
      else if (Id === 4) base105 += BaseImp + Importe;
      else exento += BaseImp;
    });
    exento += Number(voucher?.ImpTotConc || 0) + Number(voucher?.ImpOpEx || 0);
    return { base21, base105, exento };
  }, [voucher]);

  const emitDate = voucher?.CbteFch ? fmtCbteDate(voucher.CbteFch) : "";

  const startEditDescriptions = () => {
    setDesc21Draft(currentDesc21);
    setDesc10Draft(currentDesc10);
    setDescNonDraft(currentDescNon);
    setIsEditingDesc(true);
  };

  const cancelEditDescriptions = () => {
    setIsEditingDesc(false);
    setDesc21Draft(currentDesc21);
    setDesc10Draft(currentDesc10);
    setDescNonDraft(currentDescNon);
  };

  const handleSaveDescriptions = async () => {
    if (!token) {
      toast.error("Sesión expirada. Volvé a iniciar sesión.");
      return;
    }
    if (isSavingDesc) return;

    setIsSavingDesc(true);
    try {
      const res = await authFetch(
        `/api/invoices/${invoice.public_id ?? invoice.id_invoice}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            description21: desc21Draft,
            description10_5: desc10Draft,
            descriptionNonComputable: descNonDraft,
          }),
        },
        token,
      );
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(
          (err as { message?: string })?.message ||
            "No se pudieron guardar las descripciones.",
        );
      }
      const result = (await res.json()) as {
        success?: boolean;
        invoice?: { id_invoice: number; payloadAfip?: unknown };
        message?: string;
      };
      if (!result.success || !result.invoice) {
        throw new Error(result.message || "No se pudieron guardar.");
      }

      const updatedPayload = result.invoice.payloadAfip ?? {};
      setLocalDescriptions(
        (updatedPayload as {
          description21?: string[];
          description10_5?: string[];
          descriptionNonComputable?: string[];
        }) ?? null,
      );
      onInvoiceUpdated?.({
        ...invoice,
        payloadAfip: updatedPayload as Invoice["payloadAfip"],
      });
      toast.success("Descripciones actualizadas.");
      setIsEditingDesc(false);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Error al guardar descripciones.",
      );
    } finally {
      setIsSavingDesc(false);
    }
  };

  if (!cae) {
    const rejected =
      voucher?.Resultado === "R" ||
      ["rechazada", "rejected"].includes(invoice.status?.trim().toLowerCase());
    return (
      <div className="group h-fit space-y-3 rounded-3xl border border-white/10 bg-white/10 p-6 text-sky-950 shadow-md backdrop-blur transition-transform hover:scale-[0.999] dark:text-white">
        <header className="mb-2 flex items-center justify-between">
          <span className="text-sm font-medium text-amber-800 dark:text-amber-200">
            {rejected ? "Emisión rechazada" : "Sin CAE confirmado"}
          </span>
          <CurrencyChip currency={invoice.currency} />
        </header>

        <div className="rounded-2xl border border-white/10 bg-white/20 p-3 dark:bg-white/10">
          <p className="text-sm font-semibold">
            Referencia{" "}
            <span className="font-light">
              {displayInvoiceNumber(invoice.invoice_number)}
            </span>
          </p>
          <p className="text-sm">
            Fecha{" "}
            <span className="font-light">
              {formatDateOnlyInBuenosAires(invoice.issue_date)}
            </span>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="group h-fit rounded-3xl border border-white/10 bg-white/10 p-6 text-sky-950 shadow-md shadow-sky-950/10 backdrop-blur transition-transform hover:scale-[0.999] dark:text-white">
      <header className="mb-2 flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-medium text-emerald-800 dark:text-emerald-200">
            Autorizada por ARCA
          </p>
          <p className="text-[15px]">
            Comprobante N°{" "}
            <span className="font-medium">
              {displayInvoiceNumber(invoice.invoice_number)}
            </span>
          </p>
          <p className="text-sm opacity-80">{invoice.recipient}</p>
          <p className="text-sm tabular-nums">CAE {cae}</p>
        </div>

        <div className="flex flex-col items-end gap-2">
          <time className="text-xs text-sky-950/70 dark:text-white/70">
            {emitDate}
          </time>
        </div>
      </header>

      <div className="mb-4 flex w-full justify-end gap-2">
        <TipoChip tipo={voucher?.CbteTipo ?? invoice.cbte_tipo} />
        <CurrencyChip currency={invoice.currency} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-white/10 bg-white/20 p-3 shadow-sm shadow-sky-950/10 dark:bg-white/10">
          <p className="text-xs opacity-70">Base 21%</p>
          <p className="text-sm font-medium tabular-nums">
            {fmtMoney(bases.base21, invoice.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/20 p-3 shadow-sm shadow-sky-950/10 dark:bg-white/10">
          <p className="text-xs opacity-70">Base 10,5%</p>
          <p className="text-sm font-medium tabular-nums">
            {fmtMoney(bases.base105, invoice.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/20 p-3 shadow-sm shadow-sky-950/10 dark:bg-white/10">
          <p className="text-xs opacity-70">Exento / No gravado</p>
          <p className="text-sm font-medium tabular-nums">
            {fmtMoney(bases.exento, invoice.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/20 p-3 shadow-sm shadow-sky-950/10 dark:bg-white/10">
          <p className="text-xs opacity-70">Neto</p>
          <p className="text-sm font-medium tabular-nums">
            {fmtMoney(voucher?.ImpNeto, invoice.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/20 p-3 shadow-sm shadow-sky-950/10 dark:bg-white/10">
          <p className="text-xs opacity-70">IVA</p>
          <p className="text-sm font-medium tabular-nums">
            {fmtMoney(voucher?.ImpIVA, invoice.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-sky-200/40 bg-sky-50/60 p-3 shadow-sm shadow-sky-950/10 dark:border-sky-400/10 dark:bg-sky-400/10">
          <p className="text-xs opacity-70">Total</p>
          <p className="text-base font-semibold tabular-nums">
            {fmtMoney(invoice.total_amount, invoice.currency)}
          </p>
        </div>
      </div>

      {token && (
        <div className="mt-4 rounded-2xl border border-white/10 bg-white/10 p-3 shadow-sm shadow-sky-950/10 dark:bg-white/10">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-sky-950/60 dark:text-white/60">
              Descripciones
            </p>
            <button
              type="button"
              onClick={
                isEditingDesc ? cancelEditDescriptions : startEditDescriptions
              }
              className={cardActionBtnSky}
            >
              <span className={cardActionTrackClass}>
                {isEditingDesc ? (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className="size-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    strokeWidth={1.6}
                    stroke="currentColor"
                    aria-hidden
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M6 18 18 6M6 6l12 12"
                    />
                  </svg>
                ) : (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className="size-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    strokeWidth={1.5}
                    stroke="currentColor"
                    aria-hidden
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10"
                    />
                  </svg>
                )}
                <span className={cardActionTextClass}>
                  {isEditingDesc ? "Cerrar" : "Editar"}
                </span>
              </span>
            </button>
          </div>

          {isEditingDesc ? (
            <div className="mt-3 space-y-3 text-sm">
              <label className="block">
                <span className="text-xs font-medium text-sky-950/80 dark:text-white/80">
                  IVA 21%
                </span>
                <input
                  type="text"
                  value={desc21Draft}
                  onChange={(e) => setDesc21Draft(e.target.value)}
                  placeholder="Ej: Servicio 21%"
                  className="mt-1 w-full rounded-xl border border-white/10 bg-white/50 px-3 py-2 text-sm outline-none dark:bg-white/10 dark:text-white"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-sky-950/80 dark:text-white/80">
                  IVA 10,5%
                </span>
                <input
                  type="text"
                  value={desc10Draft}
                  onChange={(e) => setDesc10Draft(e.target.value)}
                  placeholder="Ej: Servicio 10,5%"
                  className="mt-1 w-full rounded-xl border border-white/10 bg-white/50 px-3 py-2 text-sm outline-none dark:bg-white/10 dark:text-white"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-sky-950/80 dark:text-white/80">
                  No computable
                </span>
                <input
                  type="text"
                  value={descNonDraft}
                  onChange={(e) => setDescNonDraft(e.target.value)}
                  placeholder="Ej: Cargo no computable"
                  className="mt-1 w-full rounded-xl border border-white/10 bg-white/50 px-3 py-2 text-sm outline-none dark:bg-white/10 dark:text-white"
                />
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelEditDescriptions}
                  className={cardActionBtnRose}
                >
                  <span className={cardActionTrackClass}>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className="size-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      strokeWidth={1.6}
                      stroke="currentColor"
                      aria-hidden
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M6 18 18 6M6 6l12 12"
                      />
                    </svg>
                    <span className={cardActionTextClass}>Cancelar</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveDescriptions}
                  disabled={isSavingDesc}
                  className={cardActionBtnEmerald}
                >
                  {isSavingDesc ? (
                    <Spinner />
                  ) : (
                    <span className={cardActionTrackClass}>
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        className="size-5"
                        viewBox="0 0 24 24"
                        fill="none"
                        strokeWidth={1.6}
                        stroke="currentColor"
                        aria-hidden
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0 1 11.186 0Z"
                        />
                      </svg>
                      <span className={cardActionTextClass}>Guardar</span>
                    </span>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 space-y-1 text-xs text-sky-950/70 dark:text-white/70">
              <p>
                IVA 21%: {currentDesc21 ? currentDesc21 : "Sin descripción"}
              </p>
              <p>
                IVA 10,5%: {currentDesc10 ? currentDesc10 : "Sin descripción"}
              </p>
              <p>
                No computable:{" "}
                {currentDescNon ? currentDescNon : "Sin descripción"}
              </p>
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex items-center justify-end">
        <a
          href={`/api/invoices/${invoice.public_id ?? invoice.id_invoice}/pdf`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Descargar PDF de la factura"
          className={`${cardActionBtnSky} inline-flex items-center gap-2 text-sm font-medium`}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="size-5"
            viewBox="0 0 24 24"
            fill="none"
            strokeWidth={1.5}
            stroke="currentColor"
            aria-hidden
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3"
            />
          </svg>
          Descargar PDF
        </a>
      </div>
    </div>
  );
}
