"use client";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { authFetch } from "@/utils/authFetch";
import {
  downloadCsvFile,
  toCsvHeaderRow,
  toCsvRow,
  formatCsvNumber,
} from "@/utils/csv";
import { formatDateOnlyInBuenosAires } from "@/lib/buenosAiresDate";
import type { OperationOrigin } from "@/lib/operationOrigin";
import GroupOperatorDetailPanel, {
  groupOperatorDetailHref,
  useGroupOperatorPaymentAccess,
} from "@/components/groups/payments/GroupOperatorDetailPanel";
import type {
  GroupFinancialReportPage,
  GroupFinancialReportRow,
  GroupReportMoney,
} from "@/lib/groups/financialReportTypes";

export type StandardReportMoney = Record<
  string,
  Partial<Omit<GroupReportMoney, "currency">>
>;
const cash = (value: number, currency: string) => {
  try {
    return new Intl.NumberFormat("es-AR", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
};
export default function GroupFinancialReport({
  token,
  origin,
  context,
  query,
  standard = {},
  standardReady = true,
  onLoaded,
}: {
  token?: string | null;
  origin: OperationOrigin;
  context: "balances" | "earnings" | "operators_insights";
  query: string;
  standard?: StandardReportMoney;
  standardReady?: boolean;
  onLoaded?: (rows: GroupFinancialReportRow[] | null) => void;
}) {
  const [rows, setRows] = useState<GroupFinancialReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openGroupId, setOpenGroupId] = useState<number | null>(null);
  const activeDetailId = useId();
  const activeDetailRef = useRef<HTMLDivElement>(null);
  const activeButtonRef = useRef<HTMLButtonElement | null>(null);
  const groupBalances = context === "balances" && origin === "groups";
  const canOpenGroupPayments = useGroupOperatorPaymentAccess(
    groupBalances && !loading ? rows[0]?.id : undefined,
    token,
  );
  useEffect(() => {
    const abort = new AbortController();
    onLoaded?.(null);
    if (origin === "standard" || !token) return () => abort.abort();
    setLoading(true);
    setError(null);
    setRows([]);
    void (async () => {
      const all: GroupFinancialReportRow[] = [];
      let cursor: number | null = null;
      do {
        const params = new URLSearchParams(query);
        params.set("context", context);
        params.set("origin", origin);
        params.set("take", "100");
        params.delete("cursor");
        if (cursor) params.set("cursor", String(cursor));
        const res = await authFetch(
          `/api/groups/finance-report?${params}`,
          { signal: abort.signal, cache: "no-store" },
          token,
        );
        const page = (await res.json()) as GroupFinancialReportPage & {
          error?: string;
        };
        if (!res.ok)
          throw new Error(
            page.error || "No se pudo cargar la actividad grupal",
          );
        all.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor && !abort.signal.aborted);
      if (!abort.signal.aborted) {
        setRows(all);
        onLoaded?.(all);
      }
    })()
      .catch((err) => {
        if (!abort.signal.aborted)
          setError(
            err instanceof Error ? err.message : "No se pudo cargar el reporte",
          );
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [token, origin, context, query, onLoaded]);
  const operator = context === "operators_insights";
  const params = new URLSearchParams(query);
  const operatorId = Number(params.get("operatorId"));
  const openGroup =
    !loading && operator ? rows.find((row) => row.id === openGroupId) : null;
  useEffect(() => {
    if (openGroup) activeDetailRef.current?.focus();
  }, [openGroup]);
  const fields: Array<{
    key: Exclude<keyof GroupReportMoney, "currency">;
    label: string;
  }> = operator
    ? [
        { key: "operatorCollected", label: "Cobros asignados (Grupales)" },
        { key: "operatorPaid", label: "Pagos a operadores" },
        { key: "operatorDue", label: "Importe programado pendiente" },
      ]
    : [
        { key: "sale", label: "Venta asignada" },
        { key: "paid", label: "Cobrado" },
        { key: "balance", label: "Saldo neto" },
      ];
  if (
    !operator &&
    rows.some((row) =>
      row.money.some(
        (money) => money.passengerCredit || money.collectedWithoutSale,
      ),
    )
  ) {
    const scope = origin === "all" ? " (grupales)" : "";
    fields.push(
      { key: "passengerDebt", label: "Pendiente de cobro" + scope },
      { key: "passengerCredit", label: "A favor de pasajeros" + scope },
      {
        key: "collectedWithoutSale",
        label: "Cobrado sin venta en esta moneda" + scope,
      },
    );
  }
  const totals = useMemo(() => {
    const result: StandardReportMoney = {};
    if (origin === "all")
      for (const [currency, money] of Object.entries(standard))
        result[currency] = { ...money };
    for (const row of rows)
      for (const money of row.money) {
        const total = result[money.currency] ?? {};
        for (const key of [
          "sale",
          "paid",
          "balance",
          "passengerDebt",
          "passengerCredit",
          "collectedWithoutSale",
          "operatorCollected",
          "operatorPaid",
          "operatorDue",
        ] as const)
          total[key] =
            Math.round(((total[key] ?? 0) + (money[key] ?? 0)) * 100) / 100;
        result[money.currency] = total;
      }
    return result;
  }, [rows, standard, origin]);
  if (origin === "standard") return null;
  const pending = loading || (origin === "all" && !standardReady);
  return (
    <section className="mb-6 space-y-4 rounded-3xl border border-white/20 bg-white/10 p-4 text-sky-950 shadow-sm dark:text-white">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {origin === "all" ? "Total combinado" : "Grupales"}
        </h2>
        <button
          type="button"
          disabled={pending || !!error}
          className="rounded-full border border-white/20 px-3 py-2 text-xs disabled:opacity-50"
          onClick={() => {
            const output = [
              toCsvHeaderRow([
                "Origen",
                "Grupal",
                "Nombre",
                "Creación",
                "Moneda",
                ...fields.map((f) => f.label),
              ]),
            ];
            if (origin === "all")
              for (const [currency, money] of Object.entries(standard))
                output.push(
                  toCsvRow([
                    { value: "Habituales (total)" },
                    { value: "" },
                    { value: "" },
                    { value: "" },
                    { value: currency },
                    ...fields.map((field) => ({
                      value:
                        money[field.key] == null
                          ? ""
                          : formatCsvNumber(money[field.key]!),
                      numeric: true,
                    })),
                  ]),
                );
            for (const row of rows)
              for (const money of row.money)
                output.push(
                  toCsvRow([
                    { value: "Grupales" },
                    { value: row.number ?? row.id },
                    { value: row.name },
                    { value: row.creationDate ?? "" },
                    { value: money.currency },
                    ...fields.map((field) => ({
                      value:
                        money[field.key] == null
                          ? ""
                          : formatCsvNumber(money[field.key]!),
                      numeric: true,
                    })),
                  ]),
                );
            downloadCsvFile(
              output.join("\r\n"),
              `actividad_${origin}_${context}.csv`,
            );
          }}
        >
          Exportar actividad {origin === "all" ? "combinada" : "grupal"}
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-amber-800 dark:text-amber-200">
          {error}
        </p>
      ) : pending ? (
        <p role="status" className="text-sm">
          Cargando actividad para los filtros aplicados…
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-4">
            {Object.entries(totals).map(([currency, money]) => (
              <div key={currency} className="space-y-1 text-sm">
                <p className="font-semibold">{currency}</p>
                {fields.map((field) => (
                  <p key={field.key}>
                    {field.label}:{" "}
                    <strong>{cash(money[field.key] ?? 0, currency)}</strong>
                  </p>
                ))}
              </div>
            ))}
          </div>
          {context === "earnings" ? (
            <p className="text-sm">
              Las comisiones grupales están pendientes de asignación. Los
              resultados por vendedor y equipo corresponden a reservas
              habituales.
            </p>
          ) : null}
          {operator ? (
            <p className="text-sm">
              Los cobros asignados a servicios grupales incluyen únicamente el
              ajuste manual registrado en cada recibo. Los recibos anteriores y
              los importes sin asignar no se reparten. Estos cobros son ingresos
              de pasajeros; los pagos al operador se muestran por separado.
            </p>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th scope="col" className="p-2">
                    Grupal
                  </th>
                  <th scope="col" className="p-2">
                    Creación
                  </th>
                  <th scope="col" className="p-2">
                    Moneda
                  </th>
                  {fields.map((field) => (
                    <th key={field.key} scope="col" className="p-2 text-right">
                      {field.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <Fragment key={row.id}>
                    {(row.money.length ? row.money : [null]).map(
                      (money, index) => (
                        <tr
                          key={money?.currency ?? "empty"}
                          className="border-t border-white/10"
                        >
                          {index === 0 ? (
                            <td
                              rowSpan={row.money.length || 1}
                              className="p-2 align-top"
                            >
                              <Link
                                className="underline"
                                href={`/groups/${row.id}`}
                              >
                                G° {row.number ?? row.id} · {row.name}
                              </Link>
                              {operator && operatorId ? (
                                <button
                                  type="button"
                                  aria-label={`${openGroupId === row.id ? "Cerrar" : "Ver"} detalle por operador de ${row.name}`}
                                  aria-expanded={openGroupId === row.id}
                                  aria-controls={
                                    openGroupId === row.id
                                      ? activeDetailId
                                      : undefined
                                  }
                                  className="mt-1 block text-left text-sm font-medium underline"
                                  onClick={(event) => {
                                    activeButtonRef.current =
                                      event.currentTarget;
                                    setOpenGroupId((selected) =>
                                      selected === row.id ? null : row.id,
                                    );
                                  }}
                                >
                                  {openGroupId === row.id
                                    ? "Cerrar detalle por operador"
                                    : "Ver detalle por operador"}
                                </button>
                              ) : groupBalances && canOpenGroupPayments ? (
                                <Link
                                  className="mt-1 block text-sm font-medium underline"
                                  href={groupOperatorDetailHref(row.id, {
                                    view: "dues",
                                  })}
                                >
                                  Vencimientos de operadores
                                  <span className="sr-only">
                                    {" "}
                                    de {row.name}
                                  </span>
                                </Link>
                              ) : null}
                            </td>
                          ) : null}
                          {index === 0 ? (
                            <td
                              rowSpan={row.money.length || 1}
                              className="p-2 align-top"
                            >
                              {formatDateOnlyInBuenosAires(row.creationDate)}
                            </td>
                          ) : null}
                          {money ? (
                            <>
                              <td className="p-2">{money.currency}</td>
                              {fields.map((field) => (
                                <td key={field.key} className="p-2 text-right">
                                  {money[field.key] == null
                                    ? "—"
                                    : cash(money[field.key]!, money.currency)}
                                </td>
                              ))}
                            </>
                          ) : (
                            <td colSpan={fields.length + 1} className="p-2">
                              Sin importes informados
                            </td>
                          )}
                        </tr>
                      ),
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length ? (
            <p className="text-sm opacity-70">
              {operator
                ? "No hay servicios ni movimientos grupales para este operador en el período."
                : "No hay actividad grupal para estos filtros."}
            </p>
          ) : null}
          {openGroup && operatorId ? (
            <div
              id={activeDetailId}
              ref={activeDetailRef}
              tabIndex={-1}
              className="space-y-2"
            >
              <div className="flex justify-end">
                <button
                  type="button"
                  className="text-sm font-medium underline"
                  onClick={() => {
                    setOpenGroupId(null);
                    activeButtonRef.current?.focus();
                  }}
                >
                  Cerrar detalle
                </button>
              </div>
              <GroupOperatorDetailPanel
                key={openGroup.id}
                groupId={openGroup.id}
                token={token}
                panel={{
                  operatorId,
                  query,
                  title: openGroup.name,
                  scopeLabel: `${params.get("dateMode") === "travel" ? "Por fecha de viaje" : "Por creación de la grupal"} · ${formatDateOnlyInBuenosAires(params.get("from"))} al ${formatDateOnlyInBuenosAires(params.get("to"))}`,
                }}
              />
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
