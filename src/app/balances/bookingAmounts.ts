import { outstandingOperatorAmount } from "@/lib/operatorPayments/outstanding";
import type { ReceiptAmounts } from "@/utils/receipts/paidByCurrency";
import {
  isBookingSalePending,
  reconcileCustomer,
} from "@/utils/receipts/serviceScope";
import {
  normalizeCurrency,
  type CurrencyTotals,
  type ServiceRowInput,
} from "./serviceRows";

type Money = number | string | null;
type OperatorDue = {
  service_id: number;
  amount: Money;
  currency: string;
  status?: string | null;
};

export type BookingFinancialInput = {
  sale_totals?: Record<string, number | string> | null;
  use_booking_sale_total_override?: boolean | null;
  services: ServiceRowInput[];
  Receipt: ReceiptAmounts[];
  OperatorDue?: OperatorDue[];
};

const empty = (): CurrencyTotals => ({ ARS: 0, USD: 0 });
const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (n?: Money) => (Number.isFinite(Number(n)) ? Number(n) : 0);

export function calculateBookingAmounts(
  booking: BookingFinancialInput,
  agencySaleTotal: boolean,
  calcMode: "manual" | "auto" | null,
) {
  const useBookingSaleTotal =
    booking.use_booking_sale_total_override ?? agencySaleTotal;
  const serviceSales = empty();
  const interest = empty();
  const cost = empty();
  const paid = empty();
  const operatorPaid = empty();
  const operatorDebt = empty();
  const scheduled = empty();
  const scheduledByService: CurrencyTotals[] = [];
  const excluded = new Set<string>();
  const observeCurrency = (code?: string | null) => {
    if (code && !normalizeCurrency(code))
      excluded.add(code.trim().toUpperCase());
  };
  const duesByService = new Map<number, OperatorDue[]>();
  for (const due of booking.OperatorDue ?? []) {
    observeCurrency(due.currency);
    const dues = duesByService.get(due.service_id) ?? [];
    dues.push(due);
    duesByService.set(due.service_id, dues);
  }

  const operatorDebtByService = booking.services.map((s) => {
    const pendingDue = empty();
    scheduledByService.push(pendingDue);
    observeCurrency(s.currency);
    const cur = normalizeCurrency(s.currency);
    if (!cur) return empty();
    serviceSales[cur] += num(s.sale_price);
    cost[cur] += num(s.cost_price);
    const split = num(s.taxableCardInterest) + num(s.vatOnCardInterest);
    interest[cur] += split > 0 ? split : num(s.card_interest);

    const applied = num(s.operator_paid);
    operatorPaid[cur] += applied;
    const debt = empty();
    const dues = duesByService.get(s.id_service ?? 0);
    let settled = 0;
    for (const due of dues || []) {
      const currency = normalizeCurrency(due.currency);
      const status = due.status?.trim().toUpperCase() ?? "";
      if (!currency || status.startsWith("CANCEL")) continue;
      if (status.startsWith("PAG")) {
        if (currency === cur) settled += num(due.amount);
      } else {
        debt[currency] += num(due.amount);
        pendingDue[currency] += num(due.amount);
        scheduled[currency] += num(due.amount);
      }
    }
    debt[cur] = round(
      outstandingOperatorAmount({
        hasDues: !!dues,
        cost: num(s.cost_price),
        pending: debt[cur],
        applied,
        settled,
      }),
    );
    operatorDebt.ARS += debt.ARS;
    operatorDebt.USD += debt.USD;
    return debt;
  });

  const customer = reconcileCustomer({
    services: booking.services,
    receipts: booking.Receipt,
    bookingSaleMode: useBookingSaleTotal,
    bookingSaleTotals: booking.sale_totals,
    manual: calcMode === "manual",
  });
  Object.keys(customer.remaining).forEach(observeCurrency);
  const saleNoInt = useBookingSaleTotal
    ? { ARS: customer.sales.ARS || 0, USD: customer.sales.USD || 0 }
    : serviceSales;
  paid.ARS = customer.paid.ARS || 0;
  paid.USD = customer.paid.USD || 0;
  const saleWithInt = empty();
  const debt = empty();
  for (const cur of ["ARS", "USD"] as const) {
    saleNoInt[cur] = round(saleNoInt[cur]);
    saleWithInt[cur] = round(
      saleNoInt[cur] + (useBookingSaleTotal ? 0 : interest[cur]),
    );
    cost[cur] = round(cost[cur]);
    paid[cur] = round(paid[cur]);
    operatorPaid[cur] = round(operatorPaid[cur]);
    operatorDebt[cur] = round(operatorDebt[cur]);
    debt[cur] = round(
      (calcMode === "manual" ? saleNoInt[cur] : saleWithInt[cur]) - paid[cur],
    );
  }
  return {
    useBookingSaleTotal,
    salePending: isBookingSalePending(
      useBookingSaleTotal,
      booking.sale_totals,
      booking.services,
    ),
    saleNoInt,
    saleWithInt,
    cost,
    paid,
    debt,
    operatorPaid,
    operatorDebt,
    customerByService: customer.rows,
    operatorDebtByService,
    scheduled,
    scheduledByService,
    excludedCurrencies: [...excluded],
  };
}

export function unpaidCost(
  cost: CurrencyTotals,
  paid: CurrencyTotals,
): CurrencyTotals {
  return { ARS: round(cost.ARS - paid.ARS), USD: round(cost.USD - paid.USD) };
}
