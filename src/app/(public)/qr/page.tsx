/* eslint-disable @next/next/no-img-element */
"use client";

import type React from "react";
import { useState } from "react";
import AgencySignupForm from "@/components/auth/AgencySignupForm";
import { trackContact } from "@/lib/meta/pixel";
import type { PlanKey } from "@/lib/billing/pricing";

const WA_NUMBER = process.env.NEXT_PUBLIC_WA_NUMBER ?? "54911XXXXXXXX";
const WA_MSG = encodeURIComponent("Hola, quiero más info sobre Ofistur.");
const WA_URL = `https://wa.me/${WA_NUMBER}?text=${WA_MSG}`;

function BenefitChip({
  color,
  icon,
  title,
  desc,
}: {
  color: "sky" | "emerald";
  icon: React.ReactNode;
  title: string;
  desc: string;
}) {
  const map = {
    sky: "border border-sky-300/80 bg-sky-100/80 text-sky-900 shadow-sky-950/10",
    emerald:
      "border border-emerald-300/50 bg-emerald-50/70 text-emerald-900 shadow-emerald-950/10",
  } as const;

  return (
    <div
      className={`flex min-w-0 flex-1 items-start gap-3 rounded-2xl px-4 py-3 text-left text-[13px] leading-snug shadow-sm ${map[color]}`}
    >
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-white/50 text-current shadow-sm shadow-black/10">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        <p className="text-[12px] opacity-80">{desc}</p>
      </div>
    </div>
  );
}

export default function QRContactPage() {
  const [plan, setPlan] = useState<PlanKey>("basico");

  return (
    <main className="min-h-dvh bg-[radial-gradient(60%_50%_at_50%_0%,#e0f2fe_0%,transparent_60%)] py-10">
      <div className="mx-auto flex max-w-xl flex-col gap-6 px-4">
        <header className="space-y-5 text-center text-sky-950">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/60 px-3 py-1 text-sm">
            <img src="/logo.png" alt="" className="size-6" />
            <span className="font-semibold">Ofistur</span>
          </div>
          <h1 className="text-3xl font-semibold leading-tight tracking-tight">
            Creá tu agencia en Ofistur
          </h1>
          <p className="text-sm leading-relaxed text-sky-950/70">
            Elegí un plan y creá tu primer usuario gerente. Después podés
            ingresar con tu email y la contraseña que elijas.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <BenefitChip
              color="sky"
              icon={<IconShield className="size-4" />}
              title="Todo en un solo lugar"
              desc="Reservas, cobros, facturas y grupales."
            />
            <BenefitChip
              color="emerald"
              icon={<IconCheckCircle className="size-4" />}
              title="Control por rol"
              desc="Administrá los accesos de tu equipo."
            />
          </div>
        </header>
        <AgencySignupForm source="qr" plan={plan} onPlanChange={setPlan} />
        <footer className="text-center text-xs text-sky-950/65">
          ¿Preferís coordinar un Meet?{" "}
          <a
            href={WA_URL}
            onClick={() => trackContact({ content_name: "qr_whatsapp" })}
            target="_blank"
            rel="noreferrer"
            className="font-medium underline underline-offset-4"
          >
            WhatsApp directo
          </a>
        </footer>
      </div>
    </main>
  );
}

function IconCheckCircle(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      strokeWidth={1.8}
      stroke="currentColor"
      fill="none"
      {...props}
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M8 12.5l2.5 2.5L16 9"
      />
    </svg>
  );
}

function IconShield(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      {...props}
    >
      <path d="M12 3l7 3v6c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6l7-3Z" />
      <path d="M9.5 12.5l2 2 3-3" />
    </svg>
  );
}
