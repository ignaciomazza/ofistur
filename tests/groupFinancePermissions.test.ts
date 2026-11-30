import { describe, expect, it } from "vitest";
import { resolveGroupFinancePermissions } from "@/lib/groups/financePermissions";

describe("group finance uses ordinary reservation finance grants", () => {
  it.each(["gerente", "administrativo", "desarrollador"])(
    "preserves all finance operations for %s",
    (role) => {
      expect(
        Object.values(resolveGroupFinancePermissions(role, [], [])).every(
          Boolean,
        ),
      ).toBe(true);
    },
  );
  it.each(["vendedor", "lider"])(
    "does not turn operational access for %s into billing, cash collection or operator payment access",
    (role) => {
      expect(resolveGroupFinancePermissions(role, [], [])).toEqual({
        receipts: false,
        receiptsRead: false,
        billing: false,
        operatorPayments: false,
        paymentPlans: true,
        summary: false,
      });
    },
  );
  it("honors explicit booking grants without exposing unrelated finance operations", () => {
    expect(
      resolveGroupFinancePermissions(
        "vendedor",
        [],
        ["receipts_form", "billing"],
      ),
    ).toMatchObject({
      receipts: true,
      receiptsRead: true,
      billing: true,
      operatorPayments: false,
      summary: false,
    });
  });
  it("keeps verification read access separate from receipt creation", () => {
    expect(
      resolveGroupFinancePermissions("marketing", ["receipts_verify"], []),
    ).toMatchObject({
      receipts: false,
      receiptsRead: true,
      billing: false,
      operatorPayments: false,
    });
  });
  it("honors delegated operator payment and balance sections", () => {
    expect(
      resolveGroupFinancePermissions(
        "vendedor",
        ["operator_payments", "balances"],
        [],
      ),
    ).toMatchObject({ operatorPayments: true, summary: true, billing: false });
  });
});
