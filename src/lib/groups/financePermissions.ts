import {
  canAccessBookingComponent,
  canAccessFinanceSection,
  normalizeRole,
  type BookingComponentKey,
  type FinanceSectionKey,
} from "@/utils/permissions";

export type GroupFinancePermissions = {
  receipts: boolean;
  receiptsRead: boolean;
  billing: boolean;
  operatorPayments: boolean;
  paymentPlans: boolean;
  summary: boolean;
};

export const EMPTY_GROUP_FINANCE_PERMISSIONS: GroupFinancePermissions = {
  receipts: false,
  receiptsRead: false,
  billing: false,
  operatorPayments: false,
  paymentPlans: false,
  summary: false,
};

/** Reuse the same grants as ordinary reservation finance; group access is not a finance grant. */
export function resolveGroupFinancePermissions(
  role: string,
  finance: FinanceSectionKey[],
  booking: BookingComponentKey[],
): GroupFinancePermissions {
  const section = (key: FinanceSectionKey) =>
    canAccessFinanceSection(role, finance, key);
  const component = (key: BookingComponentKey) =>
    canAccessBookingComponent(role, booking, key);
  const receipts = section("receipts") || component("receipts_form");
  return {
    receipts,
    receiptsRead: receipts || section("receipts_verify"),
    billing: component("billing"),
    operatorPayments:
      section("investments") ||
      section("operator_payments") ||
      component("operator_payments"),
    // Ordinary ClientPayment permits these roles to manage installments in their operational context.
    paymentPlans:
      [
        "desarrollador",
        "gerente",
        "administrativo",
        "lider",
        "vendedor",
      ].includes(normalizeRole(role)) || section("payment_plans"),
    summary: section("balances") || section("earnings"),
  };
}
