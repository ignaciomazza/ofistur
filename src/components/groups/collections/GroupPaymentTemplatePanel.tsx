"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { requestGroupApi } from "@/lib/groups/clientApi";
import { parseTemplateInstallments } from "@/lib/groups/paymentTemplatesShared";
import { buildGroupTemplateSchedule } from "@/lib/groups/paymentTemplateSchedule";
import { getOrCreateOperationRequestKey } from "@/utils/invoiceRequestKey";
import {
  todayDateKeyInBuenosAires,
  formatDateOnlyInBuenosAires,
} from "@/lib/buenosAiresDate";

type Template = {
  id_travel_group_payment_template: number;
  name: string;
  installments: unknown;
};
type Passenger = {
  id_travel_group_passenger: number;
  client_id: number | null;
  status: string;
  client: { first_name: string; last_name: string } | null;
};

const field =
  "w-full rounded-xl border border-sky-300/80 bg-white px-3 py-2 text-sm text-slate-900 dark:border-sky-600/30 dark:bg-slate-900 dark:text-slate-100";
const money = (amount: number, currency: string) =>
  `${amount.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

export default function GroupPaymentTemplatePanel({
  groupId,
  groupType,
  passengers,
  initialPassengerId,
  initialBaseDate,
  disabled,
  onApplied,
}: {
  groupId: string;
  groupType: string;
  passengers: Passenger[];
  initialPassengerId: number | null;
  initialBaseDate?: string;
  disabled?: boolean;
  onApplied: () => Promise<void>;
}) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [baseDate, setBaseDate] = useState(
    initialBaseDate || todayDateKeyInBuenosAires(),
  );
  const [selectedIds, setSelectedIds] = useState<number[]>(
    initialPassengerId ? [initialPassengerId] : [],
  );
  const [replacePending, setReplacePending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applied, setApplied] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const requestKey = useRef<string | null>(null);
  const selectedKey = [...selectedIds].sort((a, b) => a - b).join(",");

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setMessage(null);
    void requestGroupApi<{ items: Template[] }>(
      `/api/groups/config/payment-templates?target_type=${encodeURIComponent(groupType)}`,
      { credentials: "include", cache: "no-store", signal: abort.signal },
      "No pudimos cargar las plantillas.",
    )
      .then((data) => {
        if (!abort.signal.aborted) setTemplates(data.items);
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted)
          setMessage(
            error instanceof Error
              ? error.message
              : "No pudimos cargar las plantillas.",
          );
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [groupType, retry]);

  useEffect(() => {
    requestKey.current = null;
    setApplied(false);
    setMessage(null);
  }, [templateId, baseDate, selectedKey, replacePending]);

  const template = templates.find(
    (item) => String(item.id_travel_group_payment_template) === templateId,
  );
  const rows = template
    ? parseTemplateInstallments(template.installments)
    : null;
  const schedule = rows ? buildGroupTemplateSchedule(rows, baseDate) : null;
  const targets = useMemo(
    () =>
      passengers.filter(
        (p) => p.client_id && selectedIds.includes(p.id_travel_group_passenger),
      ),
    [passengers, selectedIds],
  );
  const totals = new Map<string, number>();
  for (const row of schedule ?? [])
    totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.amount);

  return (
    <details className="rounded-2xl border border-sky-300/80 bg-white p-4 text-slate-900 dark:border-sky-600/30 dark:bg-sky-950/10 dark:text-slate-100">
      <summary className="cursor-pointer text-sm font-semibold">
        Aplicar plantilla de cuotas
      </summary>
      <form
        className="mt-4 space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (
            saving ||
            applied ||
            disabled ||
            !template ||
            !schedule ||
            !targets.length
          )
            return;
          setSaving(true);
          setMessage(null);
          requestKey.current ??= getOrCreateOperationRequestKey(
            `group-payment-plan:${groupId}`,
            JSON.stringify({
              templateId: template.id_travel_group_payment_template,
              baseDate,
              passengerIds: targets
                .map((p) => p.id_travel_group_passenger)
                .sort((a, b) => a - b),
              replacePending,
              schedule,
            }),
          );
          try {
            const result = await requestGroupApi<{
              created_count: number;
              cancelled_pending_count: number;
              replayed?: boolean;
            }>(
              `/api/groups/${encodeURIComponent(groupId)}/bulk/payment-plans`,
              {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  templateId: template.id_travel_group_payment_template,
                  template_base_date: baseDate,
                  passengerIds: targets.map((p) => p.id_travel_group_passenger),
                  replacePending,
                  requestKey: requestKey.current,
                }),
              },
              "No pudimos aplicar la plantilla.",
            );
            setApplied(true);
            setMessage(
              result.replayed
                ? "Este plan ya estaba aplicado; no se duplicaron las cuotas."
                : `Plan aplicado: ${result.created_count} cuotas. Pendientes reemplazadas: ${result.cancelled_pending_count}.`,
            );
            await onApplied();
          } catch (error) {
            setMessage(
              error instanceof Error
                ? error.message
                : "No pudimos aplicar la plantilla.",
            );
          } finally {
            setSaving(false);
          }
        }}
      >
        <fieldset
          disabled={disabled || saving || loading}
          className="space-y-4 disabled:opacity-60"
        >
          <label className="block space-y-1 text-sm">
            Plantilla
            <select
              value={templateId}
              onChange={(event) => setTemplateId(event.target.value)}
              className={field}
              required
            >
              <option value="">
                {loading ? "Cargando…" : "Seleccionar plantilla"}
              </option>
              {templates.map((item) => (
                <option
                  key={item.id_travel_group_payment_template}
                  value={item.id_travel_group_payment_template}
                >
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {!loading && templates.length === 0 ? (
            <p className="text-sm">
              No hay plantillas activas disponibles para esta grupal y tu
              usuario.
            </p>
          ) : null}
          <label className="block space-y-1 text-sm">
            Fecha base de las cuotas
            <input
              type="date"
              value={baseDate}
              onChange={(event) => setBaseDate(event.target.value)}
              className={field}
              required
            />
          </label>
          <fieldset className="max-h-56 space-y-2 overflow-auto rounded-xl border border-sky-200/80 p-3 dark:border-sky-600/30">
            <legend className="px-1 text-sm font-medium">
              Pasajeros de esta salida
            </legend>
            {passengers
              .filter((p) => p.client_id)
              .map((p) => (
                <label
                  key={p.id_travel_group_passenger}
                  className="flex items-start gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(p.id_travel_group_passenger)}
                    onChange={(event) =>
                      setSelectedIds((previous) =>
                        event.target.checked
                          ? [...previous, p.id_travel_group_passenger]
                          : previous.filter(
                              (id) => id !== p.id_travel_group_passenger,
                            ),
                      )
                    }
                  />
                  <span>
                    {p.client
                      ? `${p.client.first_name} ${p.client.last_name}`
                      : `Cliente ${p.client_id}`}{" "}
                    · {p.status}
                  </span>
                </label>
              ))}
          </fieldset>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={replacePending}
              onChange={(event) => setReplacePending(event.target.checked)}
            />
            Reemplazar las cuotas pendientes de los pasajeros seleccionados
          </label>
          {replacePending ? (
            <p className="text-sm">
              Las cuotas pagadas y las asignaciones de servicios se conservan.
              Las cuotas pendientes actuales se cancelarán al aplicar el nuevo
              plan.
            </p>
          ) : null}
        </fieldset>
        {schedule ? (
          <div className="space-y-2 text-sm">
            <p className="font-semibold">Vista previa por pasajero</p>
            <ul className="space-y-1">
              {schedule.map((row, index) => (
                <li key={index}>
                  {row.label || `Cuota ${index + 1}`} ·{" "}
                  {formatDateOnlyInBuenosAires(row.due_date)} ·{" "}
                  {money(row.amount, row.currency)}
                </li>
              ))}
            </ul>
            <p>
              {targets.length} pasajeros · {schedule.length * targets.length}{" "}
              cuotas en total
            </p>
            <p className="font-semibold">
              Total del plan:{" "}
              {[...totals]
                .map(([currency, amount]) =>
                  money(Number((amount * targets.length).toFixed(2)), currency),
                )
                .join(" + ")}
            </p>
          </div>
        ) : null}
        {message ? (
          <p role="status" className="text-sm">
            {message}
          </p>
        ) : null}
        {message && !templates.length ? (
          <button
            type="button"
            onClick={() => setRetry((value) => value + 1)}
            className={field}
          >
            Reintentar carga
          </button>
        ) : null}
        <button
          type="submit"
          disabled={
            disabled ||
            loading ||
            saving ||
            applied ||
            !schedule ||
            !targets.length
          }
          className="rounded-full border border-sky-300 bg-sky-100 px-4 py-2 text-sm font-semibold text-sky-950 disabled:opacity-50 dark:bg-sky-900 dark:text-white"
        >
          {saving
            ? "Aplicando…"
            : applied
              ? "Plan aplicado"
              : "Aplicar plan a los pasajeros seleccionados"}
        </button>
      </form>
    </details>
  );
}
