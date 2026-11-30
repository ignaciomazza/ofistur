import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { CommissionBasis, CommissionRule } from "@/types/commission";

export const commissionRuleOrder: Prisma.CommissionRuleSetOrderByWithRelationInput[] =
  [{ valid_from: "desc" }, { id_rule_set: "desc" }];

type RuleVersion = {
  valid_from: Date;
  basis: CommissionBasis;
  own_pct: Prisma.Decimal;
  shares: {
    beneficiary_user_id: number;
    percent: Prisma.Decimal;
    beneficiary?: { first_name: string; last_name: string };
  }[];
};

export function toCommissionRule(version?: RuleVersion | null): CommissionRule {
  if (!version) return { basis: "PROFIT", sellerPct: 100, leaders: [] };
  return {
    basis: version.basis,
    sellerPct: Number(version.own_pct),
    leaders: version.shares.map((share) => ({
      userId: share.beneficiary_user_id,
      pct: Number(share.percent),
      ...(share.beneficiary && {
        name: `${share.beneficiary.first_name} ${share.beneficiary.last_name}`,
      }),
    })),
  };
}

export async function loadCommissionRules(
  agencyId: number,
  ownerIds: number[],
) {
  const versions = await prisma.commissionRuleSet.findMany({
    where: { id_agency: agencyId, owner_user_id: { in: ownerIds } },
    include: { shares: true },
    orderBy: commissionRuleOrder,
  });
  const versionsByOwner = new Map<number, RuleVersion[]>();
  for (const version of versions) {
    const ownerVersions = versionsByOwner.get(version.owner_user_id) ?? [];
    ownerVersions.push(version);
    versionsByOwner.set(version.owner_user_id, ownerVersions);
  }

  return (ownerId: number, createdAt: Date) =>
    toCommissionRule(
      versionsByOwner
        .get(ownerId)
        ?.find((version) => version.valid_from <= createdAt),
    );
}
