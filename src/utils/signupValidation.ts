import { z } from "zod";

export function isValidSignupCuit(value: string): boolean {
  if (!/^\d{11}$/.test(value) || /^0+$/.test(value)) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce(
    (total, weight, index) => total + Number(value[index]) * weight,
    0,
  );
  let checkDigit = 11 - (sum % 11);
  if (checkDigit === 11) checkDigit = 0;
  if (checkDigit === 10) checkDigit = 9;
  return Number(value[10]) === checkDigit;
}

export const SIGNUP_PASSWORD_HELP =
  "Usá al menos 8 caracteres, con mayúscula, minúscula, número y símbolo.";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "El texto es demasiado largo.")
    .optional()
    .default("");

export const agencySignupSchema = z
  .object({
    name: z
      .string({ required_error: "Ingresá tu nombre y apellido." })
      .trim()
      .min(2, "Ingresá tu nombre y apellido.")
      .max(120, "El nombre es demasiado largo."),
    agency: z
      .string({ required_error: "Ingresá el nombre de tu agencia." })
      .trim()
      .min(2, "Ingresá el nombre de tu agencia.")
      .max(160, "El nombre de la agencia es demasiado largo."),
    legal_name: z
      .string({ required_error: "Ingresá la razón social." })
      .trim()
      .min(2, "Ingresá la razón social.")
      .max(160, "La razón social es demasiado larga."),
    tax_id: z
      .string({ required_error: "Ingresá un CUIT válido." })
      .trim()
      .max(20, "Ingresá un CUIT válido.")
      .regex(/^[\d\s-]+$/, "Ingresá un CUIT válido.")
      .transform((value) => value.replace(/\D/g, ""))
      .refine(
        isValidSignupCuit,
        "El CUIT no es válido. Revisá los 11 dígitos.",
      ),
    email: z
      .string({ required_error: "Ingresá un email válido." })
      .trim()
      .toLowerCase()
      .max(254, "El email es demasiado largo.")
      .email("Ingresá un email válido."),
    password: z
      .string({ required_error: SIGNUP_PASSWORD_HELP })
      .min(8, SIGNUP_PASSWORD_HELP)
      .max(72, "La contraseña es demasiado larga.")
      .refine(
        (value) => new TextEncoder().encode(value).length <= 72,
        "La contraseña es demasiado larga.",
      )
      .refine(
        (value) =>
          /[a-z]/.test(value) &&
          /[A-Z]/.test(value) &&
          /\d/.test(value) &&
          /[^A-Za-z0-9]/.test(value),
        SIGNUP_PASSWORD_HELP,
      ),
    plan_key: z.enum(["basico", "medio", "pro"], {
      message: "Elegí un plan válido.",
    }),
    whatsapp: optionalText(40),
    message: optionalText(2000),
    referral_code: optionalText(120),
    website: z
      .string()
      .max(0, "No se pudo completar la solicitud.")
      .optional()
      .default(""),
  })
  .strict("Revisá los datos ingresados.");

export type AgencySignupInput = z.infer<typeof agencySignupSchema>;
export type AgencySignupField = keyof AgencySignupInput | "confirm_password";
