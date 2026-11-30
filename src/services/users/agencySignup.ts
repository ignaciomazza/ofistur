import bcrypt from "bcrypt";
import prisma from "@/lib/prisma";
import { getNextAgencyCounter } from "@/lib/agencyCounters";
import { INCLUDED_USERS } from "@/lib/billing/pricing";
import type { AgencySignupInput } from "@/utils/signupValidation";

export type SignupSource = "landing" | "qr";

export class AgencySignupConflict extends Error {
  constructor(
    public readonly field: "email" | "tax_id",
    message: string,
  ) {
    super(message);
  }
}

export async function createAgencySignup(
  input: AgencySignupInput,
  source: SignupSource,
  db = prisma,
) {
  // Never create records if password hashing fails.
  const passwordHash = await bcrypt.hash(input.password, 12);
  const [firstName, ...lastName] = input.name.split(/\s+/);

  await db.$transaction(
    async (tx) => {
      // Serialize public registrations for the same CUIT/email without changing legacy constraints.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(77446::integer, hashtext(${`signup:tax:${input.tax_id}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(77446::integer, hashtext(${`signup:email:${input.email}`}))`;

      const existingUser = await tx.user.findFirst({
        where: { email: { equals: input.email, mode: "insensitive" } },
        select: { id_user: true },
      });
      if (existingUser) {
        throw new AgencySignupConflict(
          "email",
          "Ya existe un usuario con ese email. Iniciá sesión o contactanos para recuperar el acceso.",
        );
      }

      // Existing agencies can have formatted CUITs. Never attach a new public user to one of them.
      const existingAgencies = await tx.$queryRaw<Array<{ id_agency: number }>>`
      SELECT "id_agency" FROM "Agency"
      WHERE regexp_replace("tax_id", '[^0-9]', '', 'g') = ${input.tax_id}
      LIMIT 1
    `;
      if (existingAgencies.length) {
        throw new AgencySignupConflict(
          "tax_id",
          "Ya existe una agencia con ese CUIT. Contactanos para acceder a esa agencia.",
        );
      }

      const agency = await tx.agency.create({
        data: {
          name: input.agency,
          legal_name: input.legal_name,
          tax_id: input.tax_id,
          email: input.email,
          phone: input.whatsapp || null,
        },
        select: { id_agency: true },
      });
      const agencyId = agency.id_agency;
      const userNumber = await getNextAgencyCounter(tx, agencyId, "user");
      await tx.user.create({
        data: {
          id_agency: agencyId,
          agency_user_id: userNumber,
          email: input.email,
          password: passwordHash,
          first_name: firstName,
          last_name: lastName.join(" ") || "-",
          role: "gerente",
        },
      });

      const configNumber = await getNextAgencyCounter(
        tx,
        agencyId,
        "agency_billing_config",
      );
      await tx.agencyBillingConfig.create({
        data: {
          id_agency: agencyId,
          agency_billing_config_id: configNumber,
          plan_key: input.plan_key,
          billing_users: INCLUDED_USERS,
          currency: "USD",
          start_date: new Date(),
          notes:
            "Alta web. Plan seleccionado; cobranza pendiente de activación.",
        },
      });

      const leadNumber = await getNextAgencyCounter(tx, agencyId, "lead");
      await tx.lead.create({
        data: {
          id_agency: agencyId,
          agency_lead_id: leadNumber,
          full_name: input.name,
          agency_name: input.agency,
          role: "gerente",
          team_size: "1",
          email: input.email,
          whatsapp: input.whatsapp || null,
          message:
            [
              input.message,
              input.referral_code ? `[REF:${input.referral_code}]` : "",
            ]
              .filter(Boolean)
              .join(" ") || null,
          status: "CLOSED",
          source: source === "qr" ? "qr-autosignup" : "landing-signup",
        },
      });
      // Subscription/payment activation remains separate from public account creation.
    },
    { maxWait: 5000, timeout: 15000 },
  );

  return { email: input.email, plan_key: input.plan_key };
}
