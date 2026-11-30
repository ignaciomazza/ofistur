"use client";
import React from "react";
import type { FinanceCurrency, ServiceLite } from "@/types/receipts";
import { parseAmountInput } from "@/utils/receipts/receiptForm";
import { formatMoneyInput, shouldPreferDotDecimal } from "@/utils/moneyInput";
import { Section, inputBase, pillBase, pillNeutral } from "./primitives";

type ServiceAllocationPresetMode = "manual" | "split_payment" | "use_costs";
export type ReceiptServiceAllocationSectionProps = {
  showServiceAllocationSection: boolean;
  allocationServices: ServiceLite[];
  manualServiceAllocationsEnabled: boolean;
  setManualServiceAllocationsEnabled: (next: boolean) => void;
  serviceAllocationAmountsById: Record<number, string>;
  setServiceAllocationAmount: (serviceId: number, value: string) => void;
  serviceAllocationPaymentAmountsById: Record<number, string>;
  setServiceAllocationPaymentAmount: (serviceId: number, value: string) => void;
  serviceAllocationPaymentCurrencyById: Record<number, string>;
  setServiceAllocationPaymentCurrency: (
    serviceId: number,
    currencyCode: string,
  ) => void;
  allocationPaymentCurrencyOptions: string[];
  selectedServiceCurrencies: string[];
  serviceAllocationPresetMode?: ServiceAllocationPresetMode;
  applyServiceAllocationPreset?: (preset: ServiceAllocationPresetMode) => void;
  paymentAvailableForAllocationByCurrency: Record<string, number>;

  currencies: FinanceCurrency[];
  effectiveCurrency: string;
  formatNum: (amount: number, currency?: string) => string;
  errors: Record<string, string>;
};
export default function ReceiptServiceAllocationSection({
  showServiceAllocationSection,
  allocationServices,
  manualServiceAllocationsEnabled,
  setManualServiceAllocationsEnabled,
  serviceAllocationAmountsById,
  setServiceAllocationAmount,
  serviceAllocationPaymentAmountsById,
  setServiceAllocationPaymentAmount,
  serviceAllocationPaymentCurrencyById,
  setServiceAllocationPaymentCurrency,
  allocationPaymentCurrencyOptions,
  selectedServiceCurrencies,
  serviceAllocationPresetMode,
  applyServiceAllocationPreset,
  paymentAvailableForAllocationByCurrency,
  currencies,
  effectiveCurrency,
  formatNum,
  errors,
}: ReceiptServiceAllocationSectionProps) {
  const selectedAllocationCurrency =
    allocationPaymentCurrencyOptions[0] ||
    selectedServiceCurrencies[0] ||
    "ARS";
  const normalizeCode = (raw: string | null | undefined) =>
    String(raw || "")
      .trim()
      .toUpperCase();
  const allocationSelectableCurrencies = Array.from(
    new Set(
      [
        ...currencies
          .filter((c) => c.enabled)
          .map((c) => normalizeCode(c.code)),
        ...allocationPaymentCurrencyOptions.map((code) => normalizeCode(code)),
        selectedAllocationCurrency,
      ].filter(Boolean),
    ),
  );
  const allocatedByCurrency = allocationServices.reduce<Record<string, number>>(
    (acc, service) => {
      const serviceCurrency = normalizeCode(service.currency || "ARS") || "ARS";
      const paymentCurrency =
        normalizeCode(
          serviceAllocationPaymentCurrencyById[service.id_service],
        ) || serviceCurrency;
      const amountService = parseAmountInput(
        serviceAllocationAmountsById[service.id_service] || "",
      );
      if (amountService == null || amountService <= 0) return acc;
      const amountPayment = parseAmountInput(
        serviceAllocationPaymentAmountsById[service.id_service] || "",
      );
      const isCrossCurrency = paymentCurrency !== serviceCurrency;
      const allocated =
        isCrossCurrency && amountPayment != null && amountPayment > 0
          ? amountPayment
          : amountService;
      const bucketCurrency = isCrossCurrency
        ? paymentCurrency
        : serviceCurrency;
      acc[bucketCurrency] = (acc[bucketCurrency] || 0) + allocated;
      return acc;
    },
    {},
  );
  const allocationDeltaWarnings = Array.from(
    new Set([
      ...Object.keys(paymentAvailableForAllocationByCurrency),
      ...Object.keys(allocatedByCurrency),
    ]),
  )
    .map((code) => {
      const available = paymentAvailableForAllocationByCurrency[code] || 0;
      const allocated = allocatedByCurrency[code] || 0;
      const delta = allocated - available;
      if (Math.abs(delta) <= 0.01) return null;
      return {
        code,
        available,
        allocated,
        delta,
      };
    })
    .filter(Boolean) as Array<{
    code: string;
    available: number;
    allocated: number;
    delta: number;
  }>;
  return (
    <>
      {showServiceAllocationSection && (
        <Section
          title="Ajustar monto por servicio"
          desc="Asigná cuánto del cobro corresponde a cada servicio seleccionado."
          headerRight={
            <button
              type="button"
              role="switch"
              aria-label="Ajustar monto por servicio"
              aria-checked={manualServiceAllocationsEnabled}
              onClick={() =>
                allocationServices.length > 0 &&
                setManualServiceAllocationsEnabled(
                  !manualServiceAllocationsEnabled,
                )
              }
              disabled={allocationServices.length === 0}
              className={[
                "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                manualServiceAllocationsEnabled
                  ? "bg-sky-500/70"
                  : "bg-sky-950/20 dark:bg-white/20",
                allocationServices.length === 0
                  ? "cursor-not-allowed opacity-60"
                  : "",
              ].join(" ")}
            >
              <span
                className={[
                  "inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform",
                  manualServiceAllocationsEnabled
                    ? "translate-x-5"
                    : "translate-x-1",
                ].join(" ")}
              />
            </button>
          }
        >
          <div className="space-y-3 md:col-span-2">
            {allocationServices.length === 0 && (
              <p className="text-xs text-sky-950/70 dark:text-white/70">
                Seleccioná servicios para poder asignar montos.
              </p>
            )}

            {manualServiceAllocationsEnabled &&
              allocationServices.length > 0 && (
                <>
                  {applyServiceAllocationPreset && (
                    <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-2">
                          {(
                            [
                              { value: "manual", label: "Manual" },
                              {
                                value: "split_payment",
                                label: "Dividir monto del pago",
                              },
                              { value: "use_costs", label: "Usar costos" },
                            ] as Array<{
                              value: ServiceAllocationPresetMode;
                              label: string;
                            }>
                          ).map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() =>
                                applyServiceAllocationPreset(opt.value)
                              }
                              className={[
                                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                                serviceAllocationPresetMode === opt.value
                                  ? "border-sky-300/60 bg-sky-500/15 text-sky-700 dark:text-sky-200"
                                  : "border-white/20 bg-white/10 text-sky-950/80 hover:bg-white/15 dark:text-white/80",
                              ].join(" ")}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {allocationDeltaWarnings.length > 0 && (
                    <div className="rounded-2xl border border-amber-400/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
                      {allocationDeltaWarnings.map((warn) => (
                        <p key={`alloc-delta-${warn.code}`}>
                          En {warn.code}: asignado{" "}
                          <b>{formatNum(warn.allocated, warn.code)}</b> vs
                          cobro+CF <b>{formatNum(warn.available, warn.code)}</b>{" "}
                          ({warn.delta > 0 ? "exceso" : "faltante"}{" "}
                          {formatNum(Math.abs(warn.delta), warn.code)}).
                        </p>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2">
                    {allocationServices.map((service) => {
                      const serviceCurrency = (
                        service.currency || "ARS"
                      ).toUpperCase();
                      const paymentCurrency = (
                        serviceAllocationPaymentCurrencyById[
                          service.id_service
                        ] ||
                        allocationPaymentCurrencyOptions[0] ||
                        effectiveCurrency ||
                        serviceCurrency
                      ).toUpperCase();
                      const paymentBudget =
                        paymentAvailableForAllocationByCurrency[
                          paymentCurrency
                        ] || 0;
                      const rawSale = Number(service.sale_price ?? 0);
                      const sale = Number.isFinite(rawSale) ? rawSale : 0;
                      const paymentCurrencyWithoutPayment =
                        !allocationPaymentCurrencyOptions.includes(
                          paymentCurrency,
                        );
                      return (
                        <div
                          key={`alloc-${service.id_service}`}
                          className="rounded-2xl border border-white/10 bg-white/5 p-4"
                        >
                          <div className="mb-3 text-sm font-medium">
                            Servicio interno N°{" "}
                            {service.agency_service_id != null
                              ? service.agency_service_id
                              : "—"}{" "}
                            {service.type
                              ? `· ${service.type}`
                              : service.description || "Servicio"}
                            {service.type && service.description
                              ? ` · ${service.description}`
                              : null}
                          </div>

                          <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                            <div className="md:col-span-4">
                              <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-sky-950/75 dark:text-white/75">
                                Monto servicio ({serviceCurrency})
                              </label>
                              <input
                                aria-label={`Monto servicio ${service.agency_service_id ?? service.id_service} (${serviceCurrency})`}
                                inputMode="decimal"
                                value={
                                  serviceAllocationAmountsById[
                                    service.id_service
                                  ] || ""
                                }
                                onChange={(e) =>
                                  setServiceAllocationAmount(
                                    service.id_service,
                                    formatMoneyInput(
                                      e.target.value,
                                      serviceCurrency,
                                      {
                                        preferDotDecimal:
                                          shouldPreferDotDecimal(e),
                                      },
                                    ),
                                  )
                                }
                                placeholder={formatNum(0, serviceCurrency)}
                                className={inputBase}
                              />
                            </div>

                            <div className="md:col-span-3">
                              <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-sky-950/75 dark:text-white/75">
                                Moneda cobro
                              </label>
                              <select
                                aria-label={`Moneda cobro servicio ${service.agency_service_id ?? service.id_service}`}
                                value={paymentCurrency}
                                onChange={(e) =>
                                  setServiceAllocationPaymentCurrency(
                                    service.id_service,
                                    e.target.value,
                                  )
                                }
                                className={`${inputBase} cursor-pointer appearance-none`}
                              >
                                {allocationSelectableCurrencies.map((code) => (
                                  <option
                                    key={`alloc-cur-${service.id_service}-${code}`}
                                    value={code}
                                  >
                                    {code}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="md:col-span-5">
                              {paymentCurrency !== serviceCurrency && (
                                <>
                                  <label className="ml-1 block text-xs font-semibold uppercase tracking-wide text-sky-950/75 dark:text-white/75">
                                    Contravalor ({paymentCurrency})
                                  </label>
                                  <input
                                    aria-label={`Contravalor servicio ${service.agency_service_id ?? service.id_service} (${paymentCurrency})`}
                                    inputMode="decimal"
                                    value={
                                      serviceAllocationPaymentAmountsById[
                                        service.id_service
                                      ] || ""
                                    }
                                    onChange={(e) =>
                                      setServiceAllocationPaymentAmount(
                                        service.id_service,
                                        formatMoneyInput(
                                          e.target.value,
                                          paymentCurrency,
                                          {
                                            preferDotDecimal:
                                              shouldPreferDotDecimal(e),
                                          },
                                        ),
                                      )
                                    }
                                    placeholder={formatNum(0, paymentCurrency)}
                                    className={inputBase}
                                  />
                                </>
                              )}
                            </div>
                          </div>

                          <div className="mt-2 flex flex-wrap gap-2 text-xs">
                            <span className={`${pillBase} ${pillNeutral}`}>
                              Venta: {formatNum(sale, serviceCurrency)}
                            </span>
                            <span className={`${pillBase} ${pillNeutral}`}>
                              Presupuesto:{" "}
                              {formatNum(paymentBudget, paymentCurrency)}
                            </span>
                          </div>
                          {paymentCurrencyWithoutPayment && (
                            <p className="mt-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
                              No hay pagos directos en {paymentCurrency}. Cargá
                              contravalor y verificá que la conversión por
                              servicio cierre contra cobros y conversión
                              general.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

            {errors.service_allocations && (
              <p className="text-xs text-red-600">
                {errors.service_allocations}
              </p>
            )}
          </div>
        </Section>
      )}
    </>
  );
}
