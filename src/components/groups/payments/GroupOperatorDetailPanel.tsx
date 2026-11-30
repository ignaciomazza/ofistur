"use client";

import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";
import { formatDateOnlyInBuenosAires } from "@/lib/buenosAiresDate";
import { requestGroupApi } from "@/lib/groups/clientApi";
import type { GroupFinancePermissions } from "@/lib/groups/financePermissions";
import type {
  GroupOperatorAmount,
  GroupOperatorDetail,
  GroupOperatorDetailResponse,
  GroupOperatorDueDetail,
  GroupOperatorServiceDetail,
} from "@/lib/groups/operatorDetailTypes";
import { getRegisteredOperatorDueStatus } from "./operatorDueStatus";

const number = new Intl.NumberFormat("es-AR");
const decimals = new Intl.NumberFormat("es-AR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const linkClass =
  "font-medium underline decoration-sky-500/60 underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const noteClass = "text-sm text-slate-600 dark:text-slate-300";
const selectClass =
  "min-w-0 max-w-full rounded-xl border border-sky-300/80 bg-white py-2 pl-3 pr-9 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-sky-600/40 dark:bg-sky-950";

const dueStates: Record<GroupOperatorDueDetail["state"], string> = {
  pending: "Pendiente",
  overdue: "Vencido",
  paid: "Pagado",
  cancelled: "Cancelado",
};

export function groupOperatorDetailHref(
  groupId: number,
  options: { operatorId?: number; view?: "dues"; dueId?: number } = {},
) {
  const query = new URLSearchParams({ section: "payments" });
  if (options.operatorId) query.set("operatorId", String(options.operatorId));
  if (options.view) query.set("view", options.view);
  if (options.dueId) query.set("dueId", String(options.dueId));
  return `/groups/${groupId}?${query}`;
}

export function useGroupOperatorPaymentAccess(
  groupId: number | undefined,
  token?: string | null,
) {
  const [access, setAccess] = useState<{
    groupId: number;
    token: string;
    allowed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!groupId || !token) return;
    const abort = new AbortController();
    void requestGroupApi<GroupFinancePermissions>(
      `/api/groups/${groupId}/finance/permissions`,
      {
        cache: "no-store",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
        signal: abort.signal,
      },
      "No pudimos comprobar el acceso a Pagos.",
    )
      .then(({ operatorPayments }) => {
        if (!abort.signal.aborted) {
          setAccess({ groupId, token, allowed: operatorPayments });
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setAccess({ groupId, token, allowed: false });
        }
      });
    return () => abort.abort();
  }, [groupId, token]);

  return (
    !!access &&
    access.groupId === groupId &&
    access.token === token &&
    access.allowed
  );
}

function serviceHref(groupId: number, service: GroupOperatorServiceDetail) {
  if (service.source === "booking_service") {
    return service.bookingId ? `/bookings/services/${service.bookingId}` : null;
  }
  const query = new URLSearchParams({
    section: "group",
    inventoryId: String(service.recordId),
  });
  if (service.departureId)
    query.set("departureId", String(service.departureId));
  return `/groups/${groupId}?${query}`;
}

function money(value: number | null | undefined, currency: string | null) {
  if (value == null) return "Sin dato";
  return `${decimals.format(value)} ${currency || "(sin moneda)"}`;
}

function date(value: string | null) {
  return value ? formatDateOnlyInBuenosAires(value) : "Sin fecha";
}

function MoneyLines({
  amounts,
  empty,
}: {
  amounts: GroupOperatorAmount[];
  empty: string;
}) {
  return amounts.length ? (
    <ul className="space-y-0.5 tabular-nums">
      {amounts.map(({ amount, currency }) => (
        <li key={currency} className="whitespace-nowrap">
          {money(amount, currency)}
        </li>
      ))}
    </ul>
  ) : (
    <span className={noteClass}>{empty}</span>
  );
}

function DetailTable({
  label,
  headers,
  children,
}: {
  label: string;
  headers: string[];
  children: ReactNode;
}) {
  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={label}
      className="overflow-x-auto rounded-xl border border-sky-200/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-sky-700/40"
    >
      <table className="w-full text-left text-sm [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_th]:px-3 [&_th]:py-2">
        <thead className="bg-sky-50/70 dark:bg-sky-900/30">
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col" className="font-semibold">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-sky-200/80 dark:divide-sky-700/40">
          {children}
        </tbody>
      </table>
    </div>
  );
}

function OperatorRecords({
  group,
  departures,
  operator,
  inOperatorPanel,
  canOpenGroupPayments,
  view,
  dueId,
}: Pick<GroupOperatorDetailResponse, "group" | "departures"> & {
  operator: GroupOperatorDetail;
  inOperatorPanel: boolean;
  canOpenGroupPayments: boolean;
  view?: "dues";
  dueId?: number | null;
}) {
  const headingId = useId();
  const dueRef = useId();
  const [openDuesOnly, setOpenDuesOnly] = useState(false);
  const servicesById = new Map(
    operator.services.map((service) => [service.id, service]),
  );
  const departuresById = new Map(
    departures.map((departure) => [departure.id, departure]),
  );
  const showCollected = operator.money.some(
    (row) => row.operatorCollected != null,
  );
  const openDues = operator.dues.filter(
    (due) => due.state === "pending" || due.state === "overdue",
  );
  const nextDue = openDues.find((due) => due.state === "pending");
  const displayedDues = openDuesOnly ? openDues : operator.dues;

  useEffect(() => {
    if (dueId == null) return;
    const row = document.getElementById(dueRef);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }, [dueId, dueRef]);

  const scope = (departureId: number | null) => {
    if (departureId == null) return "Grupal general";
    return departuresById.get(departureId)?.name || `Salida Nº ${departureId}`;
  };

  const serviceLink = (service: GroupOperatorServiceDetail) => {
    const href = serviceHref(group.id, service);
    return href ? (
      <Link href={href} className={linkClass}>
        {service.name}
        {service.source === "booking_service" ? (
          <span className="sr-only">
            , servicios de la reserva habitual vinculada
          </span>
        ) : null}
      </Link>
    ) : (
      service.name
    );
  };

  const dues = (
    <section aria-labelledby={`${headingId}-dues`} className="space-y-2">
      <h4 id={`${headingId}-dues`} className="font-semibold">
        Vencimientos programados
      </h4>
      <p className={noteClass}>
        Cada vencimiento conserva su importe programado y su estado registrado.
        Las imputaciones de pagos actualizan el saldo del costo del servicio.
      </p>
      {operator.dues.length ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            {nextDue ? (
              <>
                <strong>Próximo vencimiento</strong> {date(nextDue.dueDate)} ·{" "}
                {nextDue.concept} · {money(nextDue.amount, nextDue.currency)}{" "}
                programado
              </>
            ) : (
              "No hay próximos vencimientos en este ámbito."
            )}
          </p>
          <label className="flex max-w-full flex-wrap items-center gap-2 text-sm font-medium">
            Mostrar
            <select
              value={openDuesOnly ? "open" : "all"}
              onChange={(event) =>
                setOpenDuesOnly(event.target.value === "open")
              }
              className={selectClass}
            >
              <option value="all">Todos los vencimientos</option>
              <option value="open">Pendientes y vencidos</option>
            </select>
          </label>
        </div>
      ) : null}
      {displayedDues.length ? (
        <DetailTable
          label="Vencimientos programados"
          headers={[
            "Concepto",
            "Servicio",
            "Salida",
            "Vence",
            "Estado",
            "Importe programado",
          ]}
        >
          {displayedDues.map((due) => {
            const service =
              due.serviceId == null
                ? undefined
                : servicesById.get(due.serviceId);
            const active = due.id === dueId;
            const { label: registeredStatus } = getRegisteredOperatorDueStatus(
              due.status,
            );
            return (
              <tr
                key={due.id}
                id={active ? dueRef : undefined}
                tabIndex={active ? -1 : undefined}
                className={active ? "bg-sky-50 dark:bg-sky-900/30" : undefined}
              >
                <td>
                  {inOperatorPanel && canOpenGroupPayments ? (
                    <Link
                      href={groupOperatorDetailHref(group.id, {
                        operatorId: operator.id,
                        view: "dues",
                        dueId: due.id,
                      })}
                      className={linkClass}
                    >
                      {due.concept}
                    </Link>
                  ) : (
                    <span className="font-medium">{due.concept}</span>
                  )}
                  <p className={noteClass}>
                    {due.number != null ? `Nº ${due.number}` : "Sin número"}
                  </p>
                </td>
                <td>
                  {service
                    ? serviceLink(service)
                    : due.serviceRef
                      ? "Referencia sin servicio identificado"
                      : "Sin servicio"}
                </td>
                <td>{scope(due.departureId)}</td>
                <td className="whitespace-nowrap">{date(due.dueDate)}</td>
                <td
                  className={
                    due.state === "overdue"
                      ? "font-semibold text-rose-800 dark:text-rose-200"
                      : undefined
                  }
                >
                  {registeredStatus || dueStates[due.state]}
                  {due.state === "overdue" &&
                  registeredStatus &&
                  registeredStatus !== dueStates.overdue ? (
                    <span className="block">Vencido</span>
                  ) : null}
                </td>
                <td className="whitespace-nowrap tabular-nums">
                  {money(due.amount, due.currency)}
                </td>
              </tr>
            );
          })}
        </DetailTable>
      ) : (
        <p className={noteClass}>
          {openDuesOnly
            ? "No hay vencimientos pendientes o vencidos en este ámbito."
            : "No hay vencimientos registrados en este ámbito."}
        </p>
      )}
    </section>
  );

  return (
    <div className="space-y-6">
      {view === "dues" ? dues : null}

      {operator.money.length ? (
        <DetailTable
          label="Totales por moneda"
          headers={[
            "Moneda",
            "Costo informado",
            "Pagos registrados",
            "Importe programado pendiente",
            ...(showCollected ? ["Cobros de pasajeros asignados"] : []),
          ]}
        >
          {operator.money.map((row) => (
            <tr key={row.currency}>
              <th scope="row" className="font-medium">
                {row.currency}
              </th>
              <td>{money(row.cost, row.currency)}</td>
              <td>{money(row.operatorPaid, row.currency)}</td>
              <td>{money(row.operatorDue, row.currency)}</td>
              {showCollected ? (
                <td>{money(row.operatorCollected, row.currency)}</td>
              ) : null}
            </tr>
          ))}
        </DetailTable>
      ) : null}

      <section aria-labelledby={`${headingId}-services`} className="space-y-2">
        <h4 id={`${headingId}-services`} className="font-semibold">
          Servicios y costos
        </h4>
        <p className={noteClass}>
          El saldo del costo descuenta las imputaciones en la moneda del
          servicio de toda la grupal. El costo del inventario toma el total
          registrado o el costo unitario por la cantidad comprada.
        </p>
        {operator.services.length ? (
          <DetailTable
            label="Servicios y costos"
            headers={[
              "Servicio",
              "Salida",
              "Cantidad",
              "Costo unitario",
              "Costo total",
              "Imputado en el ámbito",
              "Saldo del costo",
              "Importe programado pendiente en el ámbito",
            ]}
          >
            {operator.services.map((service) => (
              <tr key={service.id}>
                <td>
                  {serviceLink(service)}
                  <p className={noteClass}>
                    {[
                      service.type,
                      service.number != null && `Nº ${service.number}`,
                      service.source === "booking_service" &&
                        "Reserva vinculada",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {!service.inScope ? (
                    <p className={noteClass}>Referencia de otro ámbito</p>
                  ) : null}
                </td>
                <td>{scope(service.departureId)}</td>
                <td>
                  {service.quantity == null
                    ? "Sin dato"
                    : number.format(service.quantity)}
                </td>
                <td className="whitespace-nowrap tabular-nums">
                  {money(service.unitCost, service.currency)}
                </td>
                <td className="whitespace-nowrap tabular-nums">
                  {money(service.cost, service.currency)}
                </td>
                <td>
                  <MoneyLines amounts={service.paid} empty="Sin imputaciones" />
                </td>
                <td className="whitespace-nowrap tabular-nums">
                  {money(service.costBalance, service.currency)}
                  {service.paidForCost != null ? (
                    <p className={noteClass}>
                      Aplicado al costo{" "}
                      {money(service.paidForCost, service.currency)}
                    </p>
                  ) : null}
                </td>
                <td>
                  <MoneyLines
                    amounts={service.pendingDues}
                    empty="Sin vencimientos pendientes"
                  />
                </td>
              </tr>
            ))}
          </DetailTable>
        ) : (
          <p className={noteClass}>
            No hay servicios identificados para este operador en este ámbito.
          </p>
        )}
      </section>

      <section aria-labelledby={`${headingId}-payments`} className="space-y-2">
        <h4 id={`${headingId}-payments`} className="font-semibold">
          Pagos al operador
        </h4>
        <p className={noteClass}>
          El importe del pago se muestra por moneda. Los cargos registrados
          reducen el importe imputable. El remanente se muestra en «Importe sin
          imputar».
        </p>
        {operator.payments.length ? (
          <DetailTable
            label="Pagos al operador"
            headers={[
              "Pago",
              "Fecha de pago",
              "Salida",
              "Importe del pago",
              "Imputaciones a servicios",
              "Importe sin imputar",
            ]}
          >
            {operator.payments.map((payment) => (
              <tr key={payment.id}>
                <td>
                  <span className="font-medium">
                    {payment.description || "Pago al operador"}
                  </span>
                  <p className={noteClass}>
                    {payment.number != null
                      ? `Nº ${payment.number}`
                      : "Sin número"}
                  </p>
                  {!inOperatorPanel ? (
                    <a
                      className={linkClass}
                      href={`/api/groups/${group.id}/finance/operator-payments/${payment.id}/pdf`}
                      aria-label={`Descargar comprobante de pago ${payment.number ?? payment.id}`}
                    >
                      Comprobante PDF
                    </a>
                  ) : null}
                </td>
                <td className="whitespace-nowrap">
                  {date(payment.paidAt)}
                  <p className={noteClass}>Alta {date(payment.createdAt)}</p>
                </td>
                <td>{scope(payment.departureId)}</td>
                <td>
                  <MoneyLines
                    amounts={payment.cash}
                    empty="Sin importe registrado"
                  />
                </td>
                <td>
                  {payment.allocations.length ? (
                    <ul className="space-y-2">
                      {payment.allocations.map((allocation, index) => {
                        const service =
                          allocation.serviceId == null
                            ? undefined
                            : servicesById.get(allocation.serviceId);
                        const amountInService =
                          allocation.serviceCurrency !==
                            allocation.paymentCurrency ||
                          allocation.amountService !== allocation.amountPayment;
                        return (
                          <li key={`${allocation.serviceRef}:${index}`}>
                            <div>
                              {service
                                ? serviceLink(service)
                                : "Referencia sin servicio identificado"}
                            </div>
                            <span className="whitespace-nowrap">
                              {money(
                                allocation.amountPayment,
                                allocation.paymentCurrency,
                              )}
                            </span>
                            {amountInService ? (
                              <p className={noteClass}>
                                En el servicio{" "}
                                {money(
                                  allocation.amountService,
                                  allocation.serviceCurrency,
                                )}
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <span className={noteClass}>
                      {payment.serviceRefs.length
                        ? "Sin imputación registrada"
                        : "Sin servicio"}
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap tabular-nums">
                  {money(
                    payment.unallocated.amount,
                    payment.unallocated.currency,
                  )}
                </td>
              </tr>
            ))}
          </DetailTable>
        ) : (
          <p className={noteClass}>No hay pagos registrados en este ámbito.</p>
        )}
      </section>

      {view === "dues" ? null : dues}
    </div>
  );
}

type OperatorDetailResult =
  | { data: GroupOperatorDetailResponse }
  | { error: string };
type ScopeOption = { value: string; label: string };

export default function GroupOperatorDetailPanel({
  groupId,
  token,
  scopeOptions,
  defaultScope = "",
  initialOperatorId,
  view,
  dueId,
  panel,
  reloadKey,
}: {
  groupId: number;
  token?: string | null;
  scopeOptions?: ScopeOption[];
  defaultScope?: string;
  initialOperatorId?: number | null;
  view?: "dues";
  dueId?: number | null;
  panel?: {
    operatorId: number;
    query: string;
    title: string;
    scopeLabel: string;
  };
  reloadKey?: number;
}) {
  const headingId = useId();
  const [scopeOverride, setScopeOverride] = useState<string | null>(null);
  const [operatorOverride, setOperatorOverride] = useState<
    number | null | undefined
  >();
  const [retry, setRetry] = useState(0);
  const canOpenGroupPayments = useGroupOperatorPaymentAccess(
    panel ? groupId : undefined,
    token,
  );
  const [loaded, setLoaded] = useState<{
    url: string;
    token: string;
    retry: number;
    reloadKey?: number;
    result: OperatorDetailResult;
  } | null>(null);
  const scope =
    scopeOverride != null &&
    scopeOptions?.some((option) => option.value === scopeOverride)
      ? scopeOverride
      : defaultScope;
  const query = new URLSearchParams(panel?.query);
  if (panel) {
    query.set("context", "operators_insights");
    query.set("operatorId", String(panel.operatorId));
  }
  if (scope) query.set("scope", scope);
  const url = `/api/groups/${groupId}/finance/operator-detail?${query}`;
  const result =
    loaded?.url === url &&
    loaded.token === token &&
    loaded.retry === retry &&
    loaded.reloadKey === reloadKey
      ? loaded.result
      : null;

  useEffect(() => {
    if (!token) return;
    const abort = new AbortController();
    const settle = (result: OperatorDetailResult) => {
      if (!abort.signal.aborted)
        setLoaded({ url, token, retry, reloadKey, result });
    };
    void requestGroupApi<GroupOperatorDetailResponse>(
      url,
      {
        cache: "no-store",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
        signal: abort.signal,
      },
      "No pudimos cargar el detalle por operador.",
    )
      .then((data) => settle({ data }))
      .catch((error: unknown) =>
        settle({
          error:
            error instanceof Error
              ? error.message
              : "No pudimos cargar el detalle por operador.",
        }),
      );
    return () => abort.abort();
  }, [url, token, retry, reloadKey]);

  const data = result && "data" in result ? result.data : null;
  const requestedOperatorId =
    panel?.operatorId ??
    (operatorOverride === undefined ? initialOperatorId : operatorOverride);
  const operator =
    data?.operators.find((item) => item.id === requestedOperatorId) ??
    (!panel &&
    operatorOverride === undefined &&
    initialOperatorId == null &&
    data?.operators.length === 1
      ? data.operators[0]
      : null);

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-2xl border border-sky-200/80 bg-white/70 p-4 text-sky-950 dark:border-sky-700/40 dark:bg-sky-950/20 dark:text-slate-100"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id={headingId} className="text-lg font-semibold">
            {panel
              ? `Detalle por operador · ${panel.title}`
              : "Detalle por operador"}
          </h3>
          {panel ? <p className={noteClass}>{panel.scopeLabel}</p> : null}
        </div>
        {panel && canOpenGroupPayments ? (
          <Link
            href={groupOperatorDetailHref(groupId, {
              operatorId: panel.operatorId,
            })}
            className={linkClass}
          >
            Abrir Pagos de la grupal
          </Link>
        ) : null}
      </div>

      {!panel ? (
        <div className="flex flex-wrap gap-4">
          {scopeOptions?.length ? (
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
              Ámbito del detalle
              <select
                value={scope}
                onChange={(event) =>
                  setScopeOverride(
                    event.target.value === defaultScope
                      ? null
                      : event.target.value,
                  )
                }
                className={selectClass}
              >
                {scopeOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {data?.operators.length ? (
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
              Operador de la grupal
              <select
                value={operator?.id ?? ""}
                onChange={(event) =>
                  setOperatorOverride(Number(event.target.value) || null)
                }
                className={selectClass}
              >
                <option value="">Elegí un operador</option>
                {data.operators.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name} · Nº {option.number}
                    {view === "dues" && option.dues.length
                      ? ` · ${option.dues.length} venc.`
                      : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}

      {!token ? (
        <p role="status" className={noteClass}>
          Esperando la sesión…
        </p>
      ) : !result ? (
        <p role="status" className={noteClass}>
          Cargando detalle por operador…
        </p>
      ) : "error" in result ? (
        <div className="flex flex-wrap items-baseline gap-3">
          <p role="alert" className="text-sm text-rose-800 dark:text-rose-200">
            {result.error}
          </p>
          <button
            type="button"
            className={linkClass}
            onClick={() => setRetry((value) => value + 1)}
          >
            Reintentar
          </button>
        </div>
      ) : operator ? (
        <OperatorRecords
          group={result.data.group}
          departures={result.data.departures}
          operator={operator}
          inOperatorPanel={!!panel}
          canOpenGroupPayments={canOpenGroupPayments}
          view={view}
          dueId={dueId}
        />
      ) : (
        <p role="status" className={noteClass}>
          {!result.data.operators.length || panel
            ? "No hay actividad de operadores identificados en este ámbito."
            : "Elegí un operador para consultar sus servicios, pagos y vencimientos."}
        </p>
      )}
    </section>
  );
}
