import { isDateKey } from "@/lib/buenosAiresDate";
import type { ParsedTemplateInstallment } from "@/lib/groups/paymentTemplatesShared";

/** Calendar-day arithmetic, independent of the server or browser time zone. */
export function buildGroupTemplateSchedule(
  rows: ParsedTemplateInstallment[],
  baseDate: string,
) {
  if (!isDateKey(baseDate)) return null;
  const base = new Date(`${baseDate}T12:00:00.000Z`);
  if (base.toISOString().slice(0, 10) !== baseDate) return null;
  return rows.map((row) => {
    const due = new Date(base);
    due.setUTCDate(due.getUTCDate() + row.due_in_days);
    return { ...row, due_date: due.toISOString().slice(0, 10) };
  });
}
