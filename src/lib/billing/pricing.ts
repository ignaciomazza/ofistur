export type PlanKey = "basico" | "medio" | "pro";
export const IVA_RATE = 0.21;
export const INCLUDED_USERS = 3;
export const EXTRA_USER_PRICE_USD = 5;

// Monthly plan prices and extra users include taxes. Storage remains an optional add-on.
export const PLAN_DATA: Record<
  PlanKey,
  { label: string; base: number; short: string }
> = {
  basico: {
    label: "Básico",
    base: 20,
    short: "Pasajeros, reservas, facturación y recibos",
  },
  medio: {
    label: "Medio",
    base: 40,
    short: "Calendario, templates, gastos y análisis",
  },
  pro: {
    label: "Pro",
    base: 50,
    short: "Asesoramiento, capacitaciones, nuevas funcionalidades",
  },
};

export const STORAGE_PLAN_DATA: Record<
  PlanKey,
  { label: string; base: number; storage_gb: number; transfer_gb: number }
> = {
  basico: {
    label: "Basico",
    base: 20,
    storage_gb: 128,
    transfer_gb: 256,
  },
  medio: {
    label: "Pro",
    base: 40,
    storage_gb: 500,
    transfer_gb: 1024,
  },
  pro: {
    label: "Max",
    base: 70,
    storage_gb: 1024,
    transfer_gb: 2048,
  },
};

export function isPlanKey(value: unknown): value is PlanKey {
  return value === "basico" || value === "medio" || value === "pro";
}

export function normalizePlanKey(value: unknown): PlanKey | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();
  return isPlanKey(normalized) ? normalized : null;
}

export function normalizeUsersCount(value: number) {
  const safe = Number.isFinite(value) ? Math.floor(value) : 1;
  return Math.max(1, safe);
}

export function calcExtraUsersCost(users: number): number {
  const n = normalizeUsersCount(users);
  return Math.max(0, n - INCLUDED_USERS) * EXTRA_USER_PRICE_USD;
}

export function calcStorageAddon(
  planKey: PlanKey,
  enabled = false,
): number {
  return enabled ? STORAGE_PLAN_DATA[planKey].base : 0;
}

export function calcMonthlyTotal(
  planKey: PlanKey,
  users: number,
  opts?: { storageEnabled?: boolean; vatRate?: number },
): number {
  return (
    PLAN_DATA[planKey].base +
    calcExtraUsersCost(users) +
    applyVat(
      calcStorageAddon(planKey, Boolean(opts?.storageEnabled)),
      opts?.vatRate ?? IVA_RATE,
    )
  );
}

export function applyVat(value: number, rate: number = IVA_RATE): number {
  const safe = Number.isFinite(value) ? value : 0;
  return safe * (1 + rate);
}

export function calcVatFromTotal(totalWithVat: number, rate: number = IVA_RATE): number {
  const safe = Number.isFinite(totalWithVat) ? totalWithVat : 0;
  return safe - safe / (1 + rate);
}
