import { describe, expect, it } from "vitest";
import { buildGroupTemplateSchedule } from "@/lib/groups/paymentTemplateSchedule";

const rows = [
  { label: "Seña", due_in_days: 0, amount: 50, currency: "USD" },
  { label: "Saldo", due_in_days: 30, amount: 150, currency: "USD" },
];
describe("group payment template schedule", () => {
  it("keeps amounts and currencies and adds calendar days across month boundaries", () => {
    expect(buildGroupTemplateSchedule(rows, "2026-01-31")).toEqual([
      { ...rows[0], due_date: "2026-01-31" },
      { ...rows[1], due_date: "2026-03-02" },
    ]);
  });
  it("handles leap years without shifting dates to the previous day", () => {
    expect(
      buildGroupTemplateSchedule(
        [{ ...rows[0], due_in_days: 1 }],
        "2028-02-28",
      )?.[0].due_date,
    ).toBe("2028-02-29");
  });
  it.each(["2026-02-30", "2026-13-01", "bad-date"])(
    "rejects invalid base date %s",
    (date) => {
      expect(buildGroupTemplateSchedule(rows, date)).toBeNull();
    },
  );
});
