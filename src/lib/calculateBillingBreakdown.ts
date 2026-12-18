import type { BillingBreakdownOverride } from "@/types/index";

export type CommissionVatMode =
  | "automatic"
  | "vat21"
  | "vat10_5"
  | "exempt"
  | "mixed";

const round = (value: number, decimals = 8) =>
  parseFloat(value.toFixed(decimals));

// Both forms supply VAT amounts on cost (not bases) and the gross sale.
export function calculateBillingBreakdown({
  cardInterestIva,
  commissionVatMode,
  costo,
  importeVenta,
  montoExento,
  montoIva10_5,
  montoIva21,
  otrosImpuestos,
  transferFeePct,
}: {
  cardInterestIva: number;
  commissionVatMode: CommissionVatMode;
  costo: number;
  importeVenta: number;
  montoExento: number;
  montoIva10_5: number;
  montoIva21: number;
  otrosImpuestos: number;
  transferFeePct: number;
}): BillingBreakdownOverride {
  const baseNetoDesglose = round(
    costo - (montoIva21 + montoIva10_5) - otrosImpuestos,
  );
  const transferFeeAmount = round(importeVenta * transferFeePct, 2);
  const taxableBase21 = montoIva21 !== 0 ? round(montoIva21 / 0.21) : 0;
  const taxableBase10_5 = montoIva10_5 !== 0 ? round(montoIva10_5 / 0.105) : 0;
  const margen = round(importeVenta - costo);
  const nonComputable = round(
    baseNetoDesglose - (montoExento + taxableBase21 + taxableBase10_5),
  );

  let commissionExempt = 0;
  let commission21 = 0;
  let commission10_5 = 0;
  let vatOnCommission21 = 0;
  let vatOnCommission10_5 = 0;

  if (commissionVatMode === "automatic") {
    const porcentajeExento =
      baseNetoDesglose !== 0 ? round(montoExento / baseNetoDesglose) : 0;
    const defaultIVA = 0.21;
    if (montoIva21 === 0 && montoIva10_5 === 0) {
      const factor = round(
        porcentajeExento + (1 - porcentajeExento) * (1 + defaultIVA),
      );
      if (factor !== 0) {
        const netComm = round(margen / factor);
        commissionExempt = round(netComm * porcentajeExento);
        const gravada = round(netComm - commissionExempt);
        commission21 = round(gravada);
        vatOnCommission21 = round(commission21 * defaultIVA);
      }
    } else {
      const costoGravable = round(baseNetoDesglose - montoExento);
      const remanente = round(
        costoGravable - (taxableBase21 + taxableBase10_5),
      );
      const eff21 = round(taxableBase21 + remanente);
      const eff10_5 = round(taxableBase10_5);
      const totalEff = round(eff21 + eff10_5);
      const w21 = totalEff !== 0 ? round(eff21 / totalEff) : 0;
      const w10_5 = totalEff !== 0 ? round(eff10_5 / totalEff) : 0;
      const factor = round(
        porcentajeExento +
          (1 - porcentajeExento) * (w21 * (1 + 0.21) + w10_5 * (1 + 0.105)),
      );
      if (factor !== 0) {
        const netComm = round(margen / factor);
        commissionExempt = round(netComm * porcentajeExento);
        const gravada = round(netComm - commissionExempt);
        commission21 = totalEff !== 0 ? round((gravada * eff21) / totalEff) : 0;
        commission10_5 =
          totalEff !== 0 ? round((gravada * eff10_5) / totalEff) : 0;
        vatOnCommission21 = round(commission21 * 0.21);
        vatOnCommission10_5 = round(commission10_5 * 0.105);
      }
    }
  } else {
    const totalBase = round(taxableBase21 + taxableBase10_5);
    const mixedWeight21 =
      totalBase > 0 ? round(taxableBase21 / totalBase, 6) : 0.5;
    const mixedWeight10_5 = round(1 - mixedWeight21, 6);

    let factor = 1;
    if (commissionVatMode === "vat21") factor = 1.21;
    if (commissionVatMode === "vat10_5") factor = 1.105;
    if (commissionVatMode === "mixed") {
      factor = round(mixedWeight21 * 1.21 + mixedWeight10_5 * 1.105, 6);
    }
    const netComm = factor !== 0 ? round(margen / factor) : 0;

    if (commissionVatMode === "exempt") {
      commissionExempt = netComm;
    } else if (commissionVatMode === "vat21") {
      commission21 = netComm;
      vatOnCommission21 = round(commission21 * 0.21);
    } else if (commissionVatMode === "vat10_5") {
      commission10_5 = netComm;
      vatOnCommission10_5 = round(commission10_5 * 0.105);
    } else if (commissionVatMode === "mixed") {
      commission21 = round(netComm * mixedWeight21, 8);
      commission10_5 = round(netComm - commission21, 8);
      vatOnCommission21 = round(commission21 * 0.21);
      vatOnCommission10_5 = round(commission10_5 * 0.105);
    }
  }

  const taxableCardInterest =
    cardInterestIva !== 0 ? round(cardInterestIva / 0.21) : 0;
  const vatOnCardInterest = round(cardInterestIva);
  const totalCommissionWithoutVAT = round(
    commissionExempt + commission21 + commission10_5,
  );
  const impIVA = round(
    montoIva21 +
      montoIva10_5 +
      vatOnCommission21 +
      vatOnCommission10_5 +
      vatOnCardInterest,
    2,
  );

  return {
    nonComputable,
    taxableBase21,
    taxableBase10_5,
    commissionExempt,
    commission21,
    commission10_5,
    vatOnCommission21,
    vatOnCommission10_5,
    totalCommissionWithoutVAT,
    impIVA,
    taxableCardInterest,
    vatOnCardInterest,
    transferFeeAmount,
    transferFeePct,
  };
}
