import { normalizeCurrencyCode, toAmountNumber } from "@/lib/groups/currency";

export const GROUP_CONTEXT_BOOKING_BASE = 700_000_000;
export const GROUP_INVENTORY_SERVICE_BASE = 900_000_000;
const INVENTORY_META_PREFIX = "[OFI_INV_META]";
const INVENTORY_META_SUFFIX = "[/OFI_INV_META]";

function toIso(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return new Date().toISOString();
  return date.toISOString();
}

export function buildSyntheticContextBookingId(args: {
  groupId: number;
  departureId?: number | null;
  passengerId?: number | null;
}): number {
  const groupPart =
    Number.isFinite(args.groupId) && args.groupId > 0
      ? Math.trunc(args.groupId)
      : 0;
  const departurePart =
    typeof args.departureId === "number" &&
    Number.isFinite(args.departureId) &&
    args.departureId > 0
      ? Math.trunc(args.departureId)
      : 0;
  const passengerPart =
    typeof args.passengerId === "number" &&
    Number.isFinite(args.passengerId) &&
    args.passengerId > 0
      ? 1
      : 0;
  return (
    GROUP_CONTEXT_BOOKING_BASE +
    groupPart * 100_000 +
    departurePart * 10 +
    passengerPart
  );
}

export function isSyntheticContextBookingId(value: number): boolean {
  const normalized = Math.trunc(Number(value));
  return (
    Number.isFinite(normalized) && normalized >= GROUP_CONTEXT_BOOKING_BASE
  );
}

export function encodeInventoryServiceId(inventoryId: number): number {
  const normalized = Math.trunc(Number(inventoryId));
  if (!Number.isFinite(normalized) || normalized <= 0)
    return GROUP_INVENTORY_SERVICE_BASE;
  return GROUP_INVENTORY_SERVICE_BASE + normalized;
}

export function decodeInventoryServiceId(serviceId: number): number | null {
  const normalized = Math.trunc(Number(serviceId));
  if (
    !Number.isFinite(normalized) ||
    normalized <= GROUP_INVENTORY_SERVICE_BASE
  ) {
    return null;
  }
  const inventoryId = normalized - GROUP_INVENTORY_SERVICE_BASE;
  return inventoryId > 0 ? inventoryId : null;
}

// Los servicios de una reserva vinculada ya están acotados por el contexto.
// Un cupo de inventario, en cambio, puede estar disponible para toda la salida.
export function passengerServices<T extends { id_service: number }>(
  services: T[],
  assignedInventoryIds: number[] = [],
  historicalServiceIds: number[] = [],
): T[] {
  const allowed = new Set([
    ...assignedInventoryIds.map(encodeInventoryServiceId),
    ...historicalServiceIds,
  ]);
  return services.filter(
    ({ id_service }) =>
      decodeInventoryServiceId(id_service) == null || allowed.has(id_service),
  );
}

export type InventoryContextServiceRow = {
  id_travel_group_inventory: number;
  agency_travel_group_inventory_id: number | null;
  travel_group_departure_id: number | null;
  inventory_type: string;
  service_type: string | null;
  label: string;
  provider: string | null;
  locator: string | null;
  currency: string | null;
  unit_cost: unknown;
  total_qty?: unknown;
  note: string | null;
  travelGroupDeparture?: {
    name: string | null;
    departure_date: Date | string | null;
    return_date: Date | string | null;
  } | null;
};

type InventoryFinancialMeta = {
  v?: unknown;
  billingMode?: unknown;
  invoiceTax?: unknown;
  operatorId?: unknown;
  pricingMode?: unknown;
  costTotalPrice?: unknown;
  saleUnitPrice?: unknown;
  saleTotalPrice?: unknown;
};

function toNonNegativeMoney(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = toAmountNumber(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Number(parsed.toFixed(2));
}

function readStoredCost(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string" &&
    !(
      value &&
      typeof value === "object" &&
      "toNumber" in value &&
      typeof value.toNumber === "function"
    )
  )
    return null;
  if (typeof value === "string" && !value.trim()) return null;
  const parsed =
    typeof value === "string" ? Number(value) : toAmountNumber(value);
  return Number.isFinite(parsed) && parsed >= 0
    ? Number(parsed.toFixed(2))
    : null;
}

export function parseInventoryFinancialMeta(
  note: string | null | undefined,
): InventoryFinancialMeta | null {
  const raw = String(note || "");
  const start = raw.indexOf(INVENTORY_META_PREFIX);
  const end = raw.indexOf(INVENTORY_META_SUFFIX);
  if (start !== 0 || end <= INVENTORY_META_PREFIX.length) return null;
  const jsonText = raw.slice(INVENTORY_META_PREFIX.length, end).trim();
  if (!jsonText) return null;
  try {
    const parsed = JSON.parse(jsonText) as InventoryFinancialMeta;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function resolveInventoryOperator(note: string | null): number | null {
  const id = parseInventoryFinancialMeta(note)?.operatorId;
  return typeof id === "number" &&
    Number.isSafeInteger(id) &&
    id > 0 &&
    id <= 2_147_483_647
    ? id
    : null;
}

export function readInventoryCost(
  row: Pick<InventoryContextServiceRow, "unit_cost" | "total_qty" | "note">,
) {
  const recordedTotal = readStoredCost(
    parseInventoryFinancialMeta(row.note)?.costTotalPrice,
  );
  const unitCost = readStoredCost(row.unit_cost);
  const quantity = Number(row.total_qty);
  if (recordedTotal != null)
    return {
      total: recordedTotal,
      unitCost,
      source: "inventory_total" as const,
    };
  if (unitCost != null && Number.isSafeInteger(quantity) && quantity > 0)
    return {
      total: Number((unitCost * quantity).toFixed(2)),
      unitCost,
      source: "inventory_unit" as const,
    };
  return { total: null, unitCost, source: null };
}

export function resolveInventorySaleUnitPrice(
  row: Pick<InventoryContextServiceRow, "unit_cost" | "total_qty" | "note">,
): number {
  const fallback = Number(toAmountNumber(row.unit_cost).toFixed(2));
  return resolveInventoryEstimatedSaleUnitPrice(row) ?? fallback;
}

export function resolveInventoryEstimatedSaleUnitPrice(
  row: Pick<InventoryContextServiceRow, "total_qty" | "note">,
): number | null {
  const meta = parseInventoryFinancialMeta(row.note);
  if (!meta) return null;

  const saleUnitPrice = toNonNegativeMoney(meta.saleUnitPrice);
  const saleTotalPrice = toNonNegativeMoney(meta.saleTotalPrice);
  const normalizedPricingMode =
    String(meta.pricingMode || "")
      .trim()
      .toUpperCase() === "VENTA_TOTAL"
      ? "VENTA_TOTAL"
      : "MANUAL";
  const totalQtyRaw = Number(row.total_qty ?? 0);
  const totalQty =
    Number.isFinite(totalQtyRaw) && totalQtyRaw > 0 ? totalQtyRaw : 0;

  if (normalizedPricingMode === "VENTA_TOTAL" && saleTotalPrice != null) {
    if (totalQty > 0) return Number((saleTotalPrice / totalQty).toFixed(2));
    return saleTotalPrice;
  }
  if (saleUnitPrice != null) return saleUnitPrice;
  if (saleTotalPrice != null) {
    if (totalQty > 0) return Number((saleTotalPrice / totalQty).toFixed(2));
    return saleTotalPrice;
  }
  return null;
}

export function resolveInventoryCostTotal(
  row: Pick<InventoryContextServiceRow, "unit_cost" | "total_qty" | "note">,
): number {
  const meta = parseInventoryFinancialMeta(row.note);
  const costTotalPrice = toNonNegativeMoney(meta?.costTotalPrice);
  if (costTotalPrice != null) return costTotalPrice;

  const unitCost = Number(toAmountNumber(row.unit_cost).toFixed(2));
  const totalQtyRaw = Number(row.total_qty ?? 0);
  const totalQty =
    Number.isFinite(totalQtyRaw) && totalQtyRaw > 0 ? totalQtyRaw : 1;
  return Number((unitCost * totalQty).toFixed(2));
}

export function mapInventoryToServiceLike(
  row: InventoryContextServiceRow,
  args: {
    bookingId: number;
    fallbackCurrency?: string | null;
    fallbackDestination?: string | null;
    salePriceOverride?: unknown;
    currencyOverride?: string | null;
  },
): Record<string, unknown> {
  const id = encodeInventoryServiceId(row.id_travel_group_inventory);
  const currency = normalizeCurrencyCode(
    args.currencyOverride || row.currency || args.fallbackCurrency || "ARS",
  );
  const salePrice =
    toNonNegativeMoney(args.salePriceOverride) ??
    resolveInventorySaleUnitPrice(row);
  const costPrice = resolveInventoryCostTotal(row);
  const type =
    String(row.service_type || row.inventory_type || "GRUPAL").trim() ||
    "GRUPAL";
  const description = String(row.label || "").trim() || `Servicio grupal ${id}`;
  const departureDateIso = toIso(row.travelGroupDeparture?.departure_date);
  const returnDateIso = toIso(
    row.travelGroupDeparture?.return_date ??
      row.travelGroupDeparture?.departure_date,
  );
  const destination =
    String(
      row.travelGroupDeparture?.name || args.fallbackDestination || "",
    ).trim() || "Salida grupal";
  const reference = String(
    row.locator || row.provider || `GRP-INV-${row.id_travel_group_inventory}`,
  ).trim();

  return {
    id_service: id,
    agency_service_id: row.agency_travel_group_inventory_id,
    type,
    description,
    note: row.note,
    sale_price: salePrice,
    cost_price: costPrice,
    destination,
    reference,
    tax_21: 0,
    tax_105: 0,
    exempt: 0,
    other_taxes: 0,
    card_interest: 0,
    taxableCardInterest: 0,
    vatOnCardInterest: 0,
    currency,
    departure_date: departureDateIso,
    return_date: returnDateIso,
    booking_id: args.bookingId,
    id_operator: 0,
    created_at: new Date().toISOString(),
  };
}
