import prisma, { Prisma } from "@/lib/prisma";
import { getOperatorCategoryNames } from "./categories";
import { computeOperatorPaymentBreakdown } from "./serviceBreakdown";
import { getOperatorPaymentAllocatableAmount } from "@/utils/investments/allocations";

type BalanceService = {
  id_service: number;
  id_operator: number;
  cost_price: number;
  currency: string;
};

type BookingScope = { id_booking: number; services: BalanceService[] };

// Una consulta por lote, incluso cuando un pago cubre varias reservas.
// Sólo se devuelven importes aplicados a los servicios visibles.
export async function loadOperatorPaidByService(
  agencyId: number,
  bookings: BookingScope[],
  partialBookings = false,
): Promise<Map<number, number>> {
  const services = bookings.flatMap((booking) => booking.services);
  const paid = new Map(services.map((service) => [service.id_service, 0]));
  if (!paid.size) return paid;

  const names = await getOperatorCategoryNames(agencyId);
  const operatorFilter: Prisma.InvestmentWhereInput = {
    id_agency: agencyId,
    OR: [
      { category: { startsWith: "operador", mode: "insensitive" } },
      { category: { in: names } },
    ],
  };
  const serviceIds = [...paid.keys()];
  const [allocations, legacy] = await Promise.all([
    prisma.investmentServiceAllocation.groupBy({
      by: ["service_id"],
      where: { service_id: { in: serviceIds }, investment: operatorFilter },
      _sum: { amount_service: true },
    }),
    prisma.investment.findMany({
      where: {
        AND: [
          operatorFilter,
          { allocations: { none: {} } },
          {
            OR: [
              { booking_id: { in: bookings.map((b) => b.id_booking) } },
              { serviceIds: { hasSome: serviceIds } },
            ],
          },
        ],
      },
      select: {
        id_investment: true,
        booking_id: true,
        serviceIds: true,
        operator_id: true,
        amount: true,
        currency: true,
        payment_fee_amount: true,
        base_amount: true,
        base_currency: true,
        counter_amount: true,
        counter_currency: true,
      },
    }),
  ]);
  for (const allocation of allocations) {
    paid.set(allocation.service_id, Number(allocation._sum.amount_service));
  }
  if (!legacy.length) return paid;

  // Para prorratear un pago antiguo por costo se necesitan todos sus pesos,
  // incluso si parte de los servicios pertenece a otra página.
  const missing = new Set(
    legacy.flatMap((p) => p.serviceIds).filter((id) => !paid.has(id)),
  );
  if (missing.size) {
    services.push(
      ...(await prisma.service.findMany({
        where: { id_agency: agencyId, id_service: { in: [...missing] } },
        select: {
          id_service: true,
          id_operator: true,
          currency: true,
          cost_price: true,
        },
      })),
    );
  }
  const byBooking = new Map(bookings.map((b) => [b.id_booking, b.services]));
  // El buscador puede devolver sólo un servicio de un pago antiguo sin
  // serviceIds. Calcular los pesos con todos los servicios de esa reserva.
  if (partialBookings) {
    const bookingIds = [
      ...new Set(
        legacy.flatMap((p) =>
          !p.serviceIds.length && p.booking_id ? [p.booking_id] : [],
        ),
      ),
    ];
    if (bookingIds.length) {
      const siblings = await prisma.service.findMany({
        where: { id_agency: agencyId, booking_id: { in: bookingIds } },
        select: {
          id_service: true,
          id_operator: true,
          cost_price: true,
          currency: true,
          booking_id: true,
        },
      });
      const known = new Set(services.map((s) => s.id_service));
      for (const id of bookingIds) byBooking.set(id, []);
      for (const sibling of siblings) {
        byBooking.get(sibling.booking_id)?.push(sibling);
        if (!known.has(sibling.id_service)) services.push(sibling);
      }
    }
  }
  const byId = new Map(services.map((s) => [s.id_service, s]));
  const breakdown = computeOperatorPaymentBreakdown({
    services: services.map((s) => ({
      service_id: s.id_service,
      service_currency: s.currency,
      service_cost: s.cost_price,
    })),
    payments: legacy.map((p) => {
      const candidates = p.serviceIds.length
        ? p.serviceIds
        : (byBooking.get(p.booking_id ?? 0) ?? [])
            .filter((s) => !p.operator_id || p.operator_id === s.id_operator)
            .map((s) => s.id_service);
      const matching = candidates.filter(
        (id) => byId.get(id)?.currency === p.currency,
      );
      return {
        payment_id: p.id_investment,
        service_ids: matching.length ? matching : candidates,
        amount: getOperatorPaymentAllocatableAmount(
          Number(p.amount),
          Number(p.payment_fee_amount),
        ),
        currency: p.currency,
        base_amount: Number(p.base_amount),
        base_currency: p.base_currency,
        counter_amount: Number(p.counter_amount),
        counter_currency: p.counter_currency,
      };
    }),
  });
  for (const payment of breakdown.payments) {
    for (const row of payment.service_rows) {
      if (!paid.has(row.service_id) || row.applied_in_payment == null) continue;
      paid.set(
        row.service_id,
        (paid.get(row.service_id) ?? 0) + row.applied_in_payment,
      );
    }
  }
  return paid;
}
