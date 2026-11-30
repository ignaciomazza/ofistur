"use client";
import { useState } from "react";
import type {
  ReceiptServiceAllocationLine,
  ServiceLite,
} from "@/types/receipts";
import { parseAmountInput } from "@/utils/receipts/receiptForm";
import { normalizeCurrencyCode } from "@/lib/groups/currency";

// Deliberately starts blank: toggling the adjustment never distributes a payment.
export function useManualServiceAllocations(
  services: ServiceLite[],
  initial: ReceiptServiceAllocationLine[],
) {
  const [enabled, setEnabled] = useState(initial.length > 0);
  const [amounts, setAmounts] = useState<Record<number, string>>(() =>
    Object.fromEntries(
      initial.map((line) => [line.service_id, String(line.amount_service)]),
    ),
  );
  const [paymentAmounts, setPaymentAmounts] = useState<Record<number, string>>(
    () =>
      Object.fromEntries(
        initial.map((line) => [
          line.service_id,
          line.amount_payment == null ? "" : String(line.amount_payment),
        ]),
      ),
  );
  const [paymentCurrencies, setPaymentCurrencies] = useState<
    Record<number, string>
  >(() =>
    Object.fromEntries(
      initial.map((line) => [
        line.service_id,
        line.payment_currency || line.service_currency || "ARS",
      ]),
    ),
  );
  const currencies = Object.fromEntries(
    services.map((service) => [
      service.id_service,
      paymentCurrencies[service.id_service] ||
        normalizeCurrencyCode(service.currency),
    ]),
  );
  const lines: ReceiptServiceAllocationLine[] = enabled
    ? services.flatMap((service) => {
        const amount = parseAmountInput(amounts[service.id_service] || "");
        if (amount == null || amount <= 0) return [];
        const currency = normalizeCurrencyCode(service.currency);
        const paymentCurrency = currencies[service.id_service];
        const paymentAmount = parseAmountInput(
          paymentAmounts[service.id_service] || "",
        );
        return [
          {
            service_id: service.id_service,
            amount_service: amount,
            service_currency: currency,
            payment_currency: paymentCurrency,
            ...(paymentCurrency !== currency
              ? { amount_payment: paymentAmount }
              : {}),
          },
        ];
      })
    : [];
  return {
    lines,
    enabled,
    section: {
      allocationServices: services,
      manualServiceAllocationsEnabled: enabled,
      setManualServiceAllocationsEnabled: setEnabled,
      serviceAllocationAmountsById: amounts,
      setServiceAllocationAmount: (id: number, value: string) =>
        setAmounts((previous) => ({ ...previous, [id]: value })),
      serviceAllocationPaymentAmountsById: paymentAmounts,
      setServiceAllocationPaymentAmount: (id: number, value: string) =>
        setPaymentAmounts((previous) => ({ ...previous, [id]: value })),
      serviceAllocationPaymentCurrencyById: currencies,
      setServiceAllocationPaymentCurrency: (id: number, value: string) =>
        setPaymentCurrencies((previous) => ({
          ...previous,
          [id]: normalizeCurrencyCode(value),
        })),
      selectedServiceCurrencies: Array.from(
        new Set(
          services.map((service) => normalizeCurrencyCode(service.currency)),
        ),
      ),
    },
  };
}
