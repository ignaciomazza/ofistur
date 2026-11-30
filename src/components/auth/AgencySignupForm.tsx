"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  EXTRA_USER_PRICE_USD,
  INCLUDED_USERS,
  PLAN_DATA,
  type PlanKey,
} from "@/lib/billing/pricing";
import { trackCompleteRegistration } from "@/lib/meta/pixel";
import {
  agencySignupSchema,
  SIGNUP_PASSWORD_HELP,
  type AgencySignupField,
} from "@/utils/signupValidation";

type Props = {
  source: "landing" | "qr";
  plan: PlanKey;
  onPlanChange: (plan: PlanKey) => void;
};

type FieldProps = {
  id: string;
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
  maxLength?: number;
  required?: boolean;
  error?: string;
  help?: string;
};

function SignupField({
  id,
  name,
  label,
  type = "text",
  autoComplete,
  maxLength,
  required = true,
  error,
  help,
}: FieldProps) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-sm font-medium text-sky-950"
      >
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        maxLength={maxLength}
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={error || help ? `${id}-help` : undefined}
        className="w-full rounded-xl border border-sky-950/15 bg-white/80 px-3 py-2.5 text-base text-sky-950 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-300/30 disabled:opacity-60"
      />
      {(error || help) && (
        <p
          id={`${id}-help`}
          className={`mt-1.5 text-xs ${error ? "text-rose-700" : "text-sky-950/65"}`}
        >
          {error || help}
        </p>
      )}
    </div>
  );
}

export default function AgencySignupForm({
  source,
  plan,
  onPlanChange,
}: Props) {
  const id = useId();
  const submitting = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<AgencySignupField, string>>
  >({});
  const [account, setAccount] = useState<{
    email: string;
    plan: PlanKey;
  } | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const raw = Object.fromEntries(data);
    const { confirm_password: confirmation, ...payload } = raw;
    const parsed = agencySignupSchema.safeParse(payload);
    const errors: Partial<Record<AgencySignupField, string>> = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as AgencySignupField;
        if (field && !errors[field]) errors[field] = issue.message;
      }
    }
    if (confirmation !== raw.password)
      errors.confirm_password = "Las contraseñas no coinciden.";
    setFieldErrors(errors);
    setError("");
    if (!parsed.success || Object.keys(errors).length) {
      if (!Object.keys(errors).length) setError("Revisá los datos ingresados.");
      const first = form.elements.namedItem(Object.keys(errors)[0]);
      if (first instanceof HTMLElement) first.focus();
      return;
    }

    submitting.current = true;
    setLoading(true);
    try {
      // Avoid authFetch's optional request-body logging for password submissions.
      const response = await fetch(
        source === "qr" ? "/api/qr-signup" : "/api/signup",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "omit",
          body: JSON.stringify(parsed.data),
        },
      );
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        field?: AgencySignupField;
      } | null;
      if (!response.ok || !result?.ok) {
        const message =
          result?.error || "No pudimos crear tu agencia. Volvé a intentar.";
        setError(message);
        if (result?.field) {
          setFieldErrors({ [result.field]: message });
          const field = form.elements.namedItem(result.field);
          if (field instanceof HTMLElement) field.focus();
        }
        return;
      }
      setAccount({ email: parsed.data.email, plan: parsed.data.plan_key });
      form.reset();
      trackCompleteRegistration({
        content_name: `${source}_signup`,
        plan: parsed.data.plan_key,
      });
    } catch {
      setError(
        "No pudimos confirmar el alta. Si ya creaste la cuenta, probá iniciar sesión; si no, volvé a intentar.",
      );
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  if (account) {
    return (
      <div
        role="status"
        className="rounded-3xl border border-emerald-300/50 bg-emerald-50/80 p-6 text-sky-950 shadow-sm sm:p-8"
      >
        <p className="text-sm font-medium text-emerald-800">Todo listo</p>
        <h3 className="mt-2 text-2xl font-semibold">
          Tu agencia ya está creada
        </h3>
        <p className="mt-3 text-sm leading-relaxed">
          Guardamos el plan {PLAN_DATA[account.plan].label}. Tu primer usuario
          es gerente y podés ingresar con <strong>{account.email}</strong> y la
          contraseña que elegiste.
        </p>
        <Link
          href={`/login?email=${encodeURIComponent(account.email)}`}
          className="mt-6 inline-flex rounded-full bg-sky-950 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-sky-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          Ingresar a Ofistur
        </Link>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-busy={loading}
      className="rounded-3xl border border-white/40 bg-white/65 p-5 text-sky-950 shadow-md shadow-sky-950/10 backdrop-blur sm:p-7"
    >
      <fieldset disabled={loading} className="min-w-0 space-y-5">
        <legend className="mb-5 text-xl font-semibold">
          Creá tu cuenta de Ofistur
        </legend>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Elegí tu plan</legend>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(PLAN_DATA) as PlanKey[]).map((key) => (
              <label
                key={key}
                className={`cursor-pointer rounded-xl border p-3 text-sm transition focus-within:ring-2 focus-within:ring-sky-400 ${plan === key ? "border-sky-500 bg-sky-50" : "border-sky-950/10 bg-white/70"}`}
              >
                <input
                  type="radio"
                  name="plan_key"
                  value={key}
                  checked={plan === key}
                  onChange={() => onPlanChange(key)}
                  className="sr-only"
                />
                <span className="block font-semibold">
                  {PLAN_DATA[key].label}
                </span>
                <span className="mt-1 block text-xs">
                  USD {PLAN_DATA[key].base}/mes
                </span>
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-sky-950/65">
            Impuestos incluidos. {INCLUDED_USERS} usuarios y grupales incluidos.
            USD {EXTRA_USER_PRICE_USD} por cada usuario extra al mes.
          </p>
        </fieldset>

        <SignupField
          id={`${id}-name`}
          name="name"
          label="Tu nombre y apellido"
          autoComplete="name"
          maxLength={120}
          error={fieldErrors.name}
        />
        <SignupField
          id={`${id}-agency`}
          name="agency"
          label="Nombre de la agencia"
          autoComplete="organization"
          maxLength={160}
          error={fieldErrors.agency}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <SignupField
            id={`${id}-legal`}
            name="legal_name"
            label="Razón social"
            maxLength={160}
            error={fieldErrors.legal_name}
          />
          <SignupField
            id={`${id}-tax`}
            name="tax_id"
            label="CUIT de la agencia"
            maxLength={20}
            error={fieldErrors.tax_id}
            help="Si sos freelance, ingresá tu CUIT."
          />
        </div>
        <SignupField
          id={`${id}-email`}
          name="email"
          label="Email de acceso"
          type="email"
          autoComplete="email"
          maxLength={254}
          error={fieldErrors.email}
        />
        <SignupField
          id={`${id}-password`}
          name="password"
          label="Elegí una contraseña"
          type="password"
          autoComplete="new-password"
          maxLength={72}
          error={fieldErrors.password}
          help={SIGNUP_PASSWORD_HELP}
        />
        <SignupField
          id={`${id}-confirm`}
          name="confirm_password"
          label="Repetí la contraseña"
          type="password"
          autoComplete="new-password"
          maxLength={72}
          error={fieldErrors.confirm_password}
        />
        <SignupField
          id={`${id}-phone`}
          name="whatsapp"
          label="WhatsApp (opcional)"
          type="tel"
          autoComplete="tel"
          maxLength={40}
          required={false}
          error={fieldErrors.whatsapp}
        />
        {source === "qr" && (
          <SignupField
            id={`${id}-referral`}
            name="referral_code"
            label="Código de referido (opcional)"
            maxLength={120}
            required={false}
            error={fieldErrors.referral_code}
          />
        )}
        {source === "qr" && (
          <div>
            <label
              htmlFor={`${id}-message`}
              className="mb-1.5 block text-sm font-medium text-sky-950"
            >
              Notas o interés (opcional)
            </label>
            <textarea
              id={`${id}-message`}
              name="message"
              maxLength={2000}
              rows={3}
              className="w-full rounded-xl border border-sky-950/15 bg-white/80 px-3 py-2.5 text-base text-sky-950 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-300/30"
            />
          </div>
        )}
        <div className="hidden" aria-hidden="true">
          <label htmlFor={`${id}-website`}>Sitio web</label>
          <input
            id={`${id}-website`}
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
          />
        </div>
        {error && (
          <p
            role="alert"
            className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800"
          >
            {error}
          </p>
        )}
        <button
          type="submit"
          className="w-full rounded-full bg-sky-950 px-5 py-3 text-sm font-medium text-white transition hover:bg-sky-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-wait disabled:opacity-60"
        >
          {loading ? "Creando tu agencia…" : "Crear mi agencia"}
        </button>
        <p className="text-center text-xs text-sky-950/70">
          ¿Ya tenés cuenta?{" "}
          <Link
            href="/login"
            className="font-medium underline underline-offset-4"
          >
            Iniciar sesión
          </Link>
        </p>
      </fieldset>
    </form>
  );
}
