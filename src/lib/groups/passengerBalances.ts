import { normalizeCurrencyCode } from "./currency";

export type PassengerBalances = {
  passengerDebt: number;
  passengerCredit: number;
  collectedWithoutSale: number;
};

// La caja acumula todos los cobros. La deuda se cancela solo para el mismo
// pasajero y moneda. Un cobro sin venta definida queda por conciliar.
export function createPassengerBalances() {
  const byCurrency = new Map<string, Map<number, [number, number]>>();

  function add(
    passengerId: number,
    currency: string,
    sale: number,
    paid: number,
  ) {
    const code = normalizeCurrencyCode(currency);
    let passengers = byCurrency.get(code);
    if (!passengers) {
      passengers = new Map();
      byCurrency.set(code, passengers);
    }
    const [beforeSale, beforePaid] = passengers.get(passengerId) ?? [0, 0];
    passengers.set(passengerId, [
      beforeSale + Math.round(sale * 100),
      beforePaid + Math.round(paid * 100),
    ]);
  }

  function totals(currency: string): PassengerBalances {
    let debt = 0;
    let credit = 0;
    let withoutSale = 0;
    for (const [sale, paid] of byCurrency
      .get(normalizeCurrencyCode(currency))
      ?.values() ?? []) {
      if (sale <= 0 && paid > 0) withoutSale += paid;
      else if (sale > paid) debt += sale - paid;
      else credit += paid - sale;
    }
    return {
      passengerDebt: debt / 100,
      passengerCredit: credit / 100,
      collectedWithoutSale: withoutSale / 100,
    };
  }
  return { add, totals };
}
