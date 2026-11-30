import { describe, expect, it } from "vitest";
import {
  canAccessFeatureByPlan,
  canAccessRouteByPlan,
  resolvePlanFeatureFromRoute,
} from "@/lib/planAccess";
import { normalizePlanKey } from "@/lib/billing/pricing";

describe("planAccess groups feature", () => {
  it("maps grouped routes to groups feature", () => {
    expect(resolvePlanFeatureFromRoute("/groups")).toBe("groups");
    expect(resolvePlanFeatureFromRoute("/groups/config")).toBe("groups");
    expect(resolvePlanFeatureFromRoute("/groups/abc123")).toBe("groups");
  });

  it.each(["basico", "medio", "pro"] as const)(
    "allows grouped routes with the %s plan",
    (plan) => {
      expect(canAccessFeatureByPlan(plan, true, "groups")).toBe(true);
      for (const route of ["/groups", "/groups/config", "/groups/abc123"]) {
        expect(canAccessRouteByPlan(plan, true, route)).toBe(true);
      }
    },
  );

  it("keeps other modules restricted by plan", () => {
    expect(canAccessRouteByPlan("basico", true, "/calendar")).toBe(false);
    expect(canAccessRouteByPlan("basico", true, "/finance/payment-plans")).toBe(false);
    expect(canAccessRouteByPlan("medio", true, "/calendar")).toBe(true);
  });

  it("normalizes plan keys before checking gated routes", () => {
    expect(normalizePlanKey("Pro")).toBe("pro");
    expect(normalizePlanKey(" BASICO ")).toBe("basico");
    expect(canAccessRouteByPlan("Pro" as never, true, "/other-incomes")).toBe(
      true,
    );
  });

  it("preserves legacy behavior for agencies without billing plan", () => {
    expect(canAccessRouteByPlan("basico", false, "/groups")).toBe(true);
    expect(canAccessRouteByPlan(null, false, "/groups/config")).toBe(true);
  });
});
