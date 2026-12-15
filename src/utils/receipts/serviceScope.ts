import {
  addMoney,
  receiptCustomerAmounts,
  reservedForApplication,
  moneyRound,
  moneyValue,
  receiptCurrency,
  type ReceiptAmounts,
} from "./paidByCurrency";

export function distributeTotal(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const cents = Number.isFinite(total) ? Math.round(total * 100) : 0;
  const positive = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sum = positive.reduce((acc, w) => acc + w, 0);

  // Redondear el acumulado evita perder centavos al exportar cada fila.
  let accumulated = 0;
  let assigned = 0;
  return positive.map((weight, index) => {
    accumulated += weight;
    const ratio = sum > 0 ? accumulated / sum : (index + 1) / weights.length;
    const next = Math.round(cents * ratio);
    const share = next - assigned;
    assigned = next;
    return share / 100;
  });
}

// serviceIds puede abarcar la reserva completa aunque se haya cobrado un
// único servicio. Conservar la selección histórica si no hay imputaciones.
export function displayedReceiptServiceIds(
  receipt: Pick<ReceiptAmounts, "serviceIds" | "service_allocations">,
): number[] {
  const applied = (receipt.service_allocations || [])
    .filter((row) => moneyValue(row.amount_service) !== 0)
    .map((row) => Number(row.service_id))
    .filter((id) => Number.isInteger(id) && id > 0);
  return [...new Set(applied.length ? applied : receipt.serviceIds || [])];
}

export function selectReceiptPdfServices<T extends { id_service: number }>(
  services: T[],
  serviceIds: number[],
  allocations: NonNullable<ReceiptAmounts["service_allocations"]>,
): T[] {
  const selected = new Set(
    displayedReceiptServiceIds({
      serviceIds,
      service_allocations: allocations,
    }),
  );
  return services.filter((service) => selected.has(service.id_service));
}

type Service = {
  id_service?: number | null;
  currency?: string | null;
  sale_price?: unknown;
  card_interest?: unknown;
  taxableCardInterest?: unknown;
  vatOnCardInterest?: unknown;
};
type Totals = Record<string, number>;

export function servicePrice(service: Service, manual: boolean) {
  const split =
    Number(service.taxableCardInterest || 0) +
    Number(service.vatOnCardInterest || 0);
  const interest = split > 0 ? split : Number(service.card_interest || 0);
  return moneyRound(Number(service.sale_price || 0) + (manual ? 0 : interest));
}

export function normalizedTotals(raw: unknown) {
  const result: Totals = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;
  for (const [key, value] of Object.entries(raw)) {
    if (value == null || String(value).trim() === "") continue;
    const amount = Number(String(value).replace(",", "."));
    if (Number.isFinite(amount) && amount >= 0)
      result[receiptCurrency(key)] = moneyRound(amount);
  }
  return result;
}

// Con el modo de paquete activo, aún se pueden usar los precios individuales
// hasta guardar el total. Un cero explícito es una decisión de la agencia.
export function isBookingSalePending(
  bookingSaleMode: boolean,
  totals: unknown,
  services: ReadonlyArray<{ sale_price?: unknown }>,
) {
  return (
    bookingSaleMode &&
    Object.keys(normalizedTotals(totals)).length === 0 &&
    !services.some((service) => Number(service.sale_price) > 0)
  );
}

// La venta del paquete y sus cobros están expresados en las monedas acordadas.
// Las imputaciones internas pueden estar en otras monedas. En venta por
// servicio, en cambio, la imputación expresa cuánto se canceló en cada uno.
export function reconcileCustomer(args: {
  services: Service[];
  receipts: ReceiptAmounts[];
  bookingSaleMode: boolean;
  bookingSaleTotals?: unknown;
  manual: boolean;
  selectedServiceIds?: number[];
}) {
  const { services, receipts, bookingSaleMode } = args;
  const rows = services.map((s, i) => ({
    id: s.id_service ?? -(i + 1),
    currency: receiptCurrency(s.currency),
    sale: servicePrice(s, bookingSaleMode || args.manual),
    paid: 0,
  }));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ordered = [...rows].sort((a, b) => a.id - b.id);
  const selected =
    !bookingSaleMode && args.selectedServiceIds?.length
      ? new Set(args.selectedServiceIds)
      : null;
  const allSales: Totals = {};
  const allPaid: Totals = {};
  const sales: Totals = {};
  const paid: Totals = {};
  const unallocated: Totals = {};
  const serviceTotals = normalizedTotals(args.bookingSaleTotals);
  if (bookingSaleMode && Object.keys(serviceTotals).length) {
    Object.assign(sales, serviceTotals);
  } else {
    for (const row of rows) {
      addMoney(allSales, row.currency, row.sale);
      if (!selected || selected.has(row.id))
        addMoney(sales, row.currency, row.sale);
    }
  }

  function distribute(
    amounts: Totals,
    scope: typeof rows,
    field: "paid" | "sale",
  ) {
    for (const [currency, amount] of Object.entries(amounts)) {
      const targets = scope.filter((row) => row.currency === currency);
      if (!targets.length && field === "paid")
        addMoney(unallocated, currency, amount);
      const outstanding = targets.map((row) =>
        Math.max(0, moneyRound(row.sale - row.paid)),
      );
      const shares = distributeTotal(
        amount,
        !bookingSaleMode && amount > 0 && outstanding.some(Boolean)
          ? outstanding
          : targets.map((row) => row.sale),
      );
      targets.forEach((row, index) => {
        row[field] = moneyRound(
          (field === "paid" ? row.paid : 0) + shares[index],
        );
      });
    }
  }

  const automatic: { amounts: Totals; scope: typeof rows; order: number }[] =
    [];
  const reservedCurrencies = new Set(
    receipts.flatMap((r) => Object.keys(reservedForApplication(r))),
  );
  for (const receipt of receipts) {
    const allocations = (receipt.service_allocations ?? []).flatMap((a) => {
      const row = byId.get(Number(a.service_id));
      return row ? [{ ...a, service_currency: row.currency }] : [];
    });
    const amounts = receiptCustomerAmounts(
      { ...receipt, service_allocations: allocations },
      !bookingSaleMode,
    );
    if (bookingSaleMode) {
      for (const [cur, value] of Object.entries(amounts))
        addMoney(paid, cur, value);
      continue;
    }
    const applied: Totals = {};
    // Si el importe imputado incluía también el excedente, limitar el
    // detalle al contravalor aplicado. Conservar las imputaciones parciales.
    const adjusted = new Map<number, number>();
    for (const code of Object.keys(reservedForApplication(receipt))) {
      const matches = allocations.filter(
        (a) => a.service_currency === code && moneyValue(a.amount_service) > 0,
      );
      const weights = matches.map((a) => moneyValue(a.amount_service));
      const available = amounts[code];
      if (
        available != null &&
        available >= 0 &&
        moneyRound(weights.reduce((a, b) => a + b, 0)) > available
      ) {
        distributeTotal(available, weights).forEach((amount, i) =>
          adjusted.set(Number(matches[i].service_id), amount),
        );
      }
    }
    for (const allocation of allocations) {
      const row = byId.get(Number(allocation.service_id));
      const amount =
        adjusted.get(Number(allocation.service_id)) ??
        moneyValue(allocation.amount_service);
      if (!row || !amount) continue;
      row.paid = moneyRound(row.paid + amount);
      addMoney(applied, row.currency, amount);
    }
    if (Object.keys(applied).length) {
      for (const code of new Set([
        ...Object.keys(amounts),
        ...Object.keys(applied),
      ]))
        addMoney(
          unallocated,
          code,
          (amounts[code] || 0) - (applied[code] || 0),
        );
      continue;
    }
    const ids = new Set(receipt.serviceIds || []);
    const scope = ids.size ? ordered.filter((row) => ids.has(row.id)) : ordered;
    const eligible = scope.length ? scope : ordered;
    for (const [code, amount] of Object.entries(amounts)) {
      automatic.push({
        amounts: { [code]: amount },
        // Con un excedente, respetar la secuencia de alta de los cobros
        // que determinó el disponible. La fecha de emisión puede ser retroactiva.
        order: reservedCurrencies.has(code) ? (receipt.id_receipt ?? 0) : 0,
        scope: eligible.filter((r) => r.currency === code),
      });
    }
  }
  // Primero las imputaciones expresas, luego las selecciones más acotadas.
  // El orden de las filas que devuelve la base no debe cambiar el resultado.
  automatic.sort(
    (a, b) =>
      a.order - b.order ||
      a.scope.length - b.scope.length ||
      a.scope
        .map((s) => s.id)
        .join(",")
        .localeCompare(b.scope.map((s) => s.id).join(",")) ||
      Object.values(a.amounts)[0] - Object.values(b.amounts)[0],
  );
  for (const item of automatic) distribute(item.amounts, item.scope, "paid");
  if (bookingSaleMode) {
    distribute(paid, ordered, "paid");
    for (const row of rows) if (!(row.currency in sales)) row.sale = 0;
    distribute(sales, ordered, "sale");
  } else {
    for (const row of rows) {
      addMoney(allPaid, row.currency, row.paid);
      if (!selected || selected.has(row.id))
        addMoney(paid, row.currency, row.paid);
    }
    for (const [code, value] of Object.entries(unallocated)) {
      addMoney(allPaid, code, value);
      if (!selected) addMoney(paid, code, value);
    }
  }
  // La selección cambia el destino del dinero, nunca aumenta el saldo cobrable.
  const remaining: Totals = {};
  for (const code of new Set([...Object.keys(sales), ...Object.keys(paid)])) {
    const local = moneyRound((sales[code] || 0) - (paid[code] || 0));
    const global = moneyRound((allSales[code] || 0) - (allPaid[code] || 0));
    remaining[code] = selected ? Math.min(local, global) : local;
  }
  const hasPendingOutsideSelection =
    !!selected &&
    rows.some(
      (row) => !selected.has(row.id) && moneyRound(row.sale - row.paid) > 0,
    );
  return {
    rows,
    sales,
    paid,
    unallocated,
    remaining,
    hasPendingOutsideSelection,
  };
}

// Dividir en partes iguales y redistribuir lo que no cabe. Expresar en centavos.
export function splitWithinBalances(total: number, limits: number[]) {
  const caps = limits.map((v) => Math.max(0, Math.round(v * 100)));
  const result = caps.map(() => 0);
  let left = Math.round(total * 100);
  const sorted = caps.map((_, i) => i).sort((a, b) => caps[a] - caps[b]);
  for (const [index, i] of sorted.entries()) {
    result[i] = Math.min(caps[i], Math.round(left / (sorted.length - index)));
    left -= result[i];
  }
  return left > 0 ? null : result.map((v) => v / 100);
}

// Una imputación manual no puede agotar el saldo de otro servicio.
// Al editar, permitir conservar o reducir un excedente histórico.
export function excessOnAllocatedServices(
  rows: ReturnType<typeof reconcileCustomer>["rows"],
  candidate: NonNullable<ReceiptAmounts["service_allocations"]>,
  previous: NonNullable<ReceiptAmounts["service_allocations"]> = [],
) {
  const before = new Map(
    previous.map((a) => [Number(a.service_id), moneyValue(a.amount_service)]),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const excess = new Set<string>();
  for (const a of candidate) {
    const row = byId.get(Number(a.service_id));
    if (!row) continue;
    const allowed = Math.max(0, row.sale - row.paid, before.get(row.id) || 0);
    if (moneyRound(moneyValue(a.amount_service) - allowed) > 0.01)
      excess.add(row.currency);
  }
  return [...excess];
}
