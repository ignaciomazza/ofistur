import { randomUUID } from "node:crypto";

/**
 * Use only with a caller-owned fictitious agency in the marked Grupales database.
 * @param {import("@prisma/client").PrismaClient | import("@prisma/client").Prisma.TransactionClient} db
 * @param {{agencyId: number, userId: number, groupId: number}} fixture
 */
export async function seedGroupOperatorDetail(
  db,
  { agencyId, userId, groupId },
) {
  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: "America/Argentina/Buenos_Aires",
  });
  function day(offset) {
    const date = new Date(`${today}T03:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date;
  }

  const agency = { id_agency: agencyId };
  const primary = { ...agency, travel_group_id: groupId };
  const operatorA = await db.operator.create({
    data: { ...agency, agency_operator_id: 1, name: "Operador Alfa QA" },
  });
  const operatorB = await db.operator.create({
    data: { ...agency, agency_operator_id: 2, name: "Operador Beta QA" },
  });
  const operatorId = operatorA.id_operator;
  const otherOperatorId = operatorB.id_operator;
  await db.travelGroup.update({
    where: { id_travel_group: groupId },
    data: { created_at: day(-8), start_date: day(20), end_date: day(30) },
  });
  const secondGroup = await db.travelGroup.create({
    data: {
      ...agency,
      id_user: userId,
      agency_travel_group_id: 2,
      name: "Segunda grupal QA",
      type: "AGENCIA",
      status: "ACTIVO",
      currency: "USD",
      created_at: day(-3),
      start_date: day(70),
      end_date: day(75),
    },
  });
  const secondGroupId = secondGroup.id_travel_group;
  const firstDeparture = await db.travelGroupDeparture.create({
    data: {
      ...primary,
      agency_travel_group_departure_id: 1,
      name: "Salida Norte QA",
      departure_date: day(20),
      return_date: day(25),
    },
  });
  const secondDeparture = await db.travelGroupDeparture.create({
    data: {
      ...primary,
      agency_travel_group_departure_id: 2,
      name: "Salida Sur QA",
      departure_date: day(40),
      return_date: day(45),
    },
  });
  const north = firstDeparture.id_travel_group_departure;
  const south = secondDeparture.id_travel_group_departure;

  async function inventory(
    number,
    label,
    scope,
    quantity,
    unitCost,
    currency,
    meta,
  ) {
    return db.travelGroupInventory.create({
      data: {
        ...scope,
        agency_travel_group_inventory_id: number,
        inventory_type: "CUPO",
        label,
        provider: operatorA.name,
        total_qty: quantity,
        assigned_qty: 1,
        unit_cost: unitCost,
        currency,
        note: meta
          ? `[OFI_INV_META]${JSON.stringify(meta)}[/OFI_INV_META]`
          : null,
      },
    });
  }
  const hotel = await inventory(
    21,
    "Hotel Norte QA",
    {
      ...primary,
      travel_group_departure_id: north,
    },
    3,
    99.99,
    "USD",
    { operatorId, costTotalPrice: 300 },
  );
  const dormant = await inventory(
    22,
    "Excursión sin movimientos QA",
    {
      ...primary,
      travel_group_departure_id: north,
    },
    2,
    25,
    "USD",
    { operatorId },
  );
  const bus = await inventory(
    23,
    "Traslado Sur QA",
    {
      ...primary,
      travel_group_departure_id: south,
    },
    3,
    12000,
    "ARS",
    { operatorId },
  );
  const missingCost = await inventory(
    24,
    "Servicio sin costo QA",
    primary,
    4,
    null,
    "USD",
    {
      operatorId,
    },
  );
  const otherOperator = await inventory(
    25,
    "Hotel Beta QA",
    {
      ...primary,
      travel_group_departure_id: north,
    },
    5,
    22,
    "USD",
    { operatorId: otherOperatorId },
  );
  const nameOnly = await inventory(
    26,
    "Coincidencia de nombre QA",
    primary,
    1,
    990,
    "USD",
    null,
  );
  const sibling = await inventory(
    27,
    "Servicio segunda grupal QA",
    {
      ...agency,
      travel_group_id: secondGroupId,
    },
    2,
    30,
    "USD",
    { operatorId },
  );
  const serviceId = (row) => 900_000_000 + row.id_travel_group_inventory;

  for (const [index, currency] of ["USD", "ARS"].entries()) {
    await db.creditAccount.create({
      data: {
        ...agency,
        agency_credit_account_id: index + 1,
        operator_id: operatorId,
        currency,
        balance: 0,
      },
    });
  }

  async function due(
    number,
    concept,
    departureId,
    owner,
    ref,
    offset,
    amount,
    status,
    currency = "USD",
  ) {
    return db.travelGroupOperatorDue.create({
      data: {
        ...primary,
        agency_travel_group_operator_due_id: number,
        travel_group_departure_id: departureId,
        operator_id: owner,
        service_ref: ref,
        due_date: day(offset),
        concept,
        amount,
        status,
        currency,
      },
    });
  }
  const overdue = await due(
    21,
    "Hotel vencido QA",
    north,
    operatorId,
    String(serviceId(hotel)),
    -2,
    45,
    "PENDIENTE",
  );
  const upcoming = await due(
    22,
    "Hotel próximo QA",
    north,
    operatorId,
    String(serviceId(hotel)),
    2,
    100,
    "PENDIENTE",
  );
  const paid = await due(
    23,
    "Hotel pagado QA",
    north,
    operatorId,
    String(serviceId(hotel)),
    4,
    80,
    "PAGADA",
  );
  const paidLegacy = await due(
    30,
    "Hotel liquidado histórico QA",
    north,
    operatorId,
    String(serviceId(hotel)),
    -4,
    81,
    "PAGADO",
  );
  const cancelled = await due(
    24,
    "Hotel anulado QA",
    north,
    operatorId,
    String(serviceId(hotel)),
    1,
    900,
    "CANCELADA",
  );
  const partial = await due(
    25,
    "Estado parcial histórico QA",
    north,
    operatorId,
    String(serviceId(hotel)),
    6,
    70,
    "PARCIAL",
  );
  const noService = await due(
    26,
    "Vencimiento sin servicio QA",
    null,
    operatorId,
    null,
    1,
    31,
    "PENDIENTE",
  );
  const otherDue = await due(
    27,
    "Vencimiento Beta QA",
    north,
    otherOperatorId,
    String(serviceId(otherOperator)),
    3,
    91,
    "PENDIENTE",
  );
  const wrongRef = await due(
    28,
    "Vencimiento referencia ajena QA",
    null,
    operatorId,
    String(serviceId(sibling)),
    5,
    13,
    "PENDIENTE",
  );
  const looseRef = await due(
    29,
    "Vencimiento referencia textual QA",
    north,
    null,
    `anterior-${serviceId(hotel)}`,
    0,
    89,
    "PENDIENTE",
  );

  // Old payments have references but no per-service imputation.
  const historical = await db.travelGroupOperatorPayment.create({
    data: {
      ...primary,
      agency_travel_group_operator_payment_id: 21,
      travel_group_departure_id: north,
      operator_id: operatorId,
      description: "Pago histórico con referencia QA",
      category: "Operador",
      amount: 27,
      currency: "USD",
      paid_at: day(-3),
      service_refs: [serviceId(hotel)],
    },
  });
  const secondPayment = await db.travelGroupOperatorPayment.create({
    data: {
      ...agency,
      travel_group_id: secondGroupId,
      agency_travel_group_operator_payment_id: 22,
      operator_id: operatorId,
      category: "Operador",
      description: "Pago segunda grupal QA",
      amount: 14,
      currency: "USD",
      paid_at: day(-1),
    },
  });

  async function startCounter(key, next_value) {
    await db.agencyCounter.create({ data: { ...agency, key, next_value } });
  }
  await startCounter("travel_group_operator_due", 31);
  await startCounter("travel_group_operator_payment", 31);

  function allocation(paymentAmount, serviceAmount, currency) {
    return [
      {
        service_id: serviceId(hotel),
        amount_payment: paymentAmount,
        amount_service: serviceAmount,
        payment_currency: currency,
        service_currency: "USD",
        fx_rate: currency === "USD" ? null : paymentAmount / serviceAmount,
      },
    ];
  }
  function payment(
    description,
    amount,
    currency,
    paymentAllocation,
    fee,
    departureId = north,
  ) {
    return {
      departureId,
      operator_id: operatorId,
      category: "Operador",
      description,
      amount,
      currency,
      paid_at: day(-1).toISOString().slice(0, 10),
      payment_method: "Transferencia",
      payment_fee_amount: fee,
      allocations: paymentAllocation,
      excess_action: "carry",
      excess_missing_account_action: "block",
      request_key: randomUUID(),
    };
  }
  return {
    day,
    secondGroupId,
    north,
    south,
    operatorId,
    otherOperatorId,
    serviceId,
    inventory: {
      hotel,
      dormant,
      bus,
      missingCost,
      otherOperator,
      nameOnly,
      sibling,
    },
    dues: {
      overdue,
      upcoming,
      paid,
      paidLegacy,
      cancelled,
      partial,
      noService,
      otherDue,
      wrongRef,
      looseRef,
    },
    payments: { historical, secondPayment },
    allocation,
    usdPayment: payment(
      "Pago USD QA",
      100,
      "USD",
      allocation(60, 60, "USD"),
      5,
    ),
    arsPayment: payment(
      "Pago ARS QA",
      40000,
      "ARS",
      allocation(30000, 30, "ARS"),
      1000,
    ),
    unassignedPayment: payment("Pago sin imputación QA", 19, "USD", [], 0),
    dueFromForm: {
      departureId: south,
      serviceId: serviceId(bus),
      concept: "Vencimiento Sur desde formulario QA",
      dueDate: day(3).toISOString().slice(0, 10),
      status: "PENDIENTE",
      currency: "ARS",
      amount: 9000,
    },
  };
}
