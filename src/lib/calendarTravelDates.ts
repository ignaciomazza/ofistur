import { toDateKeyInBuenosAiresLegacySafe } from "@/lib/buenosAiresDate";

export function calendarTravelOverlaps(
  departure: Date | string | null,
  returnDate: Date | string | null,
  range: { from: string | null; to: string | null },
) {
  if (range.from && range.to && range.from > range.to) return false;

  const start = toDateKeyInBuenosAiresLegacySafe(departure);
  if (!start || (range.to && start > range.to)) return false;
  if (!range.from || start >= range.from) return true;

  const end = toDateKeyInBuenosAiresLegacySafe(returnDate);
  return end !== null && end >= range.from;
}
