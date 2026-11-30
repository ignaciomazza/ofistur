export function normalizeCurrencyCode(raw: unknown): string {
  const base = String(raw || "ARS")
    .trim()
    .toUpperCase();
  if (!base) return "ARS";
  if (["$", "AR$", "PES"].includes(base)) return "ARS";
  if (["U$S", "US$", "USD$", "DOL"].includes(base)) return "USD";
  return base;
}

export function toAmountNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  // Prisma Decimal implements toNumber without requiring Prisma in browser bundles.
  if (
    value &&
    typeof value === "object" &&
    "toNumber" in value &&
    typeof value.toNumber === "function"
  ) {
    return value.toNumber();
  }
  return 0;
}
