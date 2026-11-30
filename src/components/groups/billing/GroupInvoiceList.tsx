"use client";
import Link from "next/link";
import InvoiceList from "@/components/invoices/InvoiceList";
import type { Invoice } from "@/types";
import {
  formatDateOnlyInBuenosAires,
  toDateKeyInBuenosAiresLegacySafe,
} from "@/lib/buenosAiresDate";
import { normalizeCurrencyCode } from "@/lib/groups/currency";

function getFiscalSearchHref(
  invoice: Invoice,
  groupId: string,
  passengerId: number,
) {
  const params = new URLSearchParams({
    buscar: "historico",
    group: groupId,
    passenger: String(invoice.travel_group_passenger_id ?? passengerId),
    record: String(-invoice.id_invoice),
  });
  const date = toDateKeyInBuenosAiresLegacySafe(invoice.issue_date);
  if (date) {
    params.set("from", date);
    params.set("to", date);
  }
  if (invoice.currency?.trim()) {
    params.set("currency", normalizeCurrencyCode(invoice.currency));
  }
  if (Number.isFinite(invoice.total_amount)) {
    params.set("amount", invoice.total_amount.toFixed(2));
  }
  return `/invoices?${params}`;
}

export default function GroupInvoiceList({
  invoices,
  groupId,
  passengerId,
  loading = false,
}: {
  invoices: Invoice[];
  groupId: string;
  passengerId: number;
  loading?: boolean;
}) {
  const fiscal = invoices.filter((invoice) => !invoice.is_internal);
  const internal = invoices.filter((invoice) => invoice.is_internal);
  return (
    <div className="space-y-4">
      <InvoiceList
        invoices={fiscal}
        loading={loading}
        emptyMessage="Todavía no hay facturas fiscales para este pasajero."
      />
      {internal.length ? (
        <details className="rounded-2xl border border-white/10 bg-white/10 p-4 text-sm">
          <summary className="cursor-pointer font-medium">
            Registros internos históricos ({internal.length})
          </summary>
          <p className="mt-2">
            Estos registros guardan los datos internos de la grupal. La
            referencia interna identifica el registro. El CAE y el PDF figuran
            en el comprobante fiscal si se emitió por separado.
          </p>
          <ul className="mt-3 divide-y divide-sky-950/10 dark:divide-white/10">
            {internal.map((invoice) => (
              <li
                key={invoice.id_invoice}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
              >
                <span>
                  Referencia interna {invoice.invoice_number} ·{" "}
                  {invoice.recipient} ·{" "}
                  {invoice.total_amount.toLocaleString("es-AR", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{" "}
                  {invoice.currency} ·{" "}
                  {formatDateOnlyInBuenosAires(invoice.issue_date)}
                </span>
                <Link
                  href={getFiscalSearchHref(invoice, groupId, passengerId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  prefetch={false}
                  className="font-medium underline underline-offset-2"
                  aria-label={`Buscar comprobante fiscal por la referencia interna ${invoice.invoice_number} (abre en otra pestaña)`}
                >
                  Buscar comprobante fiscal
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
