import { describe, expect, it } from "vitest";
import { agencySignupSchema } from "@/utils/signupValidation";

const valid = {
  name: " Ana Pérez ",
  agency: " Agencia de ejemplo ",
  legal_name: " Agencia de ejemplo SA ",
  tax_id: "30-12345678-1",
  email: " Ana@Example.COM ",
  password: "Elegida2026!",
  plan_key: "medio",
};

describe("public registration validation", () => {
  it("normalizes the email, CUIT and agency details before saving", () => {
    expect(agencySignupSchema.parse(valid)).toMatchObject({
      name: "Ana Pérez",
      agency: "Agencia de ejemplo",
      email: "ana@example.com",
      tax_id: "30123456781",
      password: valid.password,
      plan_key: "medio",
    });
  });

  it.each(["basico", "medio", "pro"])("accepts the %s plan", (plan_key) => {
    expect(agencySignupSchema.safeParse({ ...valid, plan_key }).success).toBe(
      true,
    );
  });

  it.each(["", "00000000000", "30-12345678-9", "abc30123456781"])(
    "rejects an invalid CUIT: %s",
    (tax_id) =>
      expect(agencySignupSchema.safeParse({ ...valid, tax_id }).success).toBe(
        false,
      ),
  );

  it.each([
    "simple",
    "mayus2026!",
    "MAYUS2026!",
    "SinNumeros!",
    "SinSimbolos2026",
    "Aa1!" + "a".repeat(69),
    "Aa1!" + "😀".repeat(18),
  ])("rejects unsafe or truncated passwords", (password) =>
    expect(agencySignupSchema.safeParse({ ...valid, password }).success).toBe(
      false,
    ),
  );

  it("rejects empty agency details after trimming", () => {
    expect(
      agencySignupSchema.safeParse({ ...valid, agency: "   " }).success,
    ).toBe(false);
    expect(
      agencySignupSchema.safeParse({ ...valid, legal_name: "   " }).success,
    ).toBe(false);
  });

  it("rejects hidden bot fields and caller-supplied privileges or pricing", () => {
    for (const extra of [
      { website: "https://spam.example" },
      { role: "desarrollador" },
      { billing_users: 1 },
      { plan_key: "free" },
      { id_agency: 42 },
    ]) {
      expect(agencySignupSchema.safeParse({ ...valid, ...extra }).success).toBe(
        false,
      );
    }
  });
});
