import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  encodeInventoryServiceId,
  readInventoryCost,
} from "@/lib/groups/inventoryServiceRefs";
import {
  buildGroupOperatorDetails,
  groupOperatorScope,
} from "@/services/groups/operatorDetail";
import type { GroupOperatorServiceSource } from "@/services/groups/operatorServices";

const inventoryId = 12;
const serviceId = encodeInventoryServiceId(inventoryId);
const sharedService: GroupOperatorServiceSource = {
  id: serviceId,
  recordId: inventoryId,
  number: 2,
  source: "inventory",
  departureId: null,
  operatorId: 7,
  bookingId: null,
  name: "Cupo compartido",
  type: "Alojamiento",
  quantity: 2,
  unitCost: 50,
  cost: 100,
  currency: "USD",
  costSource: "inventory_total",
};
const day = new Date("2026-11-26T03:00:00.000Z");
const operators = [
  { id_operator: 7, agency_operator_id: 1, name: "Operador A" },
  { id_operator: 8, agency_operator_id: 2, name: "Operador B" },
];
type Records = Parameters<typeof buildGroupOperatorDetails>[0];

const data: Records = {
  services: [sharedService],
  receipts: [],
  payments: [
    {
      id_travel_group_operator_payment: 5,
      agency_travel_group_operator_payment_id: 5,
      travel_group_id: 1,
      travel_group_departure_id: 2,
      travel_group_passenger_id: null,
      operator_id: 7,
      description: "Transferencia",
      amount: new Prisma.Decimal(41000),
      currency: "ARS",
      paid_at: day,
      created_at: day,
      payment_method: "Transferencia",
      account: null,
      service_refs: [serviceId],
      payload: {
        payment_fee_amount: 1000,
        allocations: [
          {
            service_id: serviceId,
            amount_payment: 40000,
            payment_currency: "ARS",
            amount_service: 40,
            service_currency: "USD",
            fx_rate: 1000,
          },
        ],
      },
    },
  ],
  dues: [
    {
      id_travel_group_operator_due: 9,
      agency_travel_group_operator_due_id: 9,
      travel_group_id: 1,
      travel_group_departure_id: 2,
      travel_group_passenger_id: null,
      operator_id: null,
      concept: "Cuota",
      service_ref: String(serviceId),
      due_date: day,
      status: "PENDIENTE",
      amount: new Prisma.Decimal(80),
      currency: "USD",
    },
  ],
};

describe("detalle de operadores en Grupales", () => {
  it("keeps shared cost in the group, applies cross-departure coverage, and preserves the scheduled due", () => {
    const [general] = buildGroupOperatorDetails(
      data,
      operators,
      (id) => id == null,
      false,
      "2026-11-26",
    );
    expect(general.payments).toEqual([]);
    expect(general.dues).toEqual([]);
    expect(general.services[0]).toMatchObject({
      inScope: true,
      paid: [],
      paidForCost: 40,
      costBalance: 60,
    });

    const [departure] = buildGroupOperatorDetails(
      data,
      operators,
      (id) => id === 2,
      false,
      "2026-11-26",
    );
    expect(departure.services[0]).toMatchObject({
      inScope: false,
      paid: [{ currency: "USD", amount: 40 }],
      pendingDues: [{ currency: "USD", amount: 80 }],
      paidForCost: null,
      costBalance: null,
    });
    expect(departure.money).toEqual([
      { currency: "ARS", cost: null, operatorPaid: 41000, operatorDue: 0 },
      { currency: "USD", cost: null, operatorPaid: 0, operatorDue: 80 },
    ]);
    expect(departure.dues[0]).toMatchObject({
      serviceId,
      state: "pending",
      amount: 80,
    });
    expect(departure.payments[0].unallocated).toEqual({
      currency: "ARS",
      amount: 0,
    });
  });

  it("keeps explicit historical owners and excludes malformed references from the service balance", () => {
    const [due] = data.dues;
    const [payment] = data.payments;
    const result = buildGroupOperatorDetails(
      {
        ...data,
        payments: [{ ...payment, operator_id: 8 }],
        dues: [
          { ...due, operator_id: 8 },
          {
            ...due,
            id_travel_group_operator_due: 10,
            service_ref: `cupos ${serviceId}`,
          },
        ],
      },
      operators,
      () => true,
      false,
    );
    expect(result[0].services[0]).toMatchObject({
      paid: [],
      paidForCost: 0,
      costBalance: 100,
    });
    expect(result[0].dues).toEqual([]);
    expect(result[1].dues).toHaveLength(1);
    expect(result[1].dues[0]).toMatchObject({
      serviceId: null,
      serviceRef: String(serviceId),
    });
    expect(result[1].payments[0].allocations[0]).toMatchObject({
      serviceId: null,
      serviceRef: serviceId,
    });
  });

  it("excludes all paid statuses from scheduled dues while keeping an unresolved partial amount", () => {
    const [due] = data.dues;
    const [detail] = buildGroupOperatorDetails(
      {
        ...data,
        payments: [],
        dues: ["PAGO", "PAGADA", "PAGADO", "PARCIAL"].map((status, index) => ({
          ...due,
          id_travel_group_operator_due:
            due.id_travel_group_operator_due + index,
          status,
        })),
      },
      operators,
      () => true,
      false,
      "2026-11-25",
    );

    expect(detail.dues.map(({ status, state }) => [status, state])).toEqual([
      ["PAGO", "paid"],
      ["PAGADA", "paid"],
      ["PAGADO", "paid"],
      ["PARCIAL", "pending"],
    ]);
    expect(detail.money).toMatchObject([{ currency: "USD", operatorDue: 80 }]);
    expect(detail.services[0].pendingDues).toEqual([
      { currency: "USD", amount: 80 },
    ]);
  });

  it("selects legacy midnight travel dates and leaves out unrelated departures", () => {
    const inScope = groupOperatorScope(
      {
        created_at: day,
        start_date: null,
        departures: [
          {
            id_travel_group_departure: 2,
            departure_date: new Date("2026-11-26T00:00:00.000Z"),
          },
        ],
      },
      { from: "2026-11-26", to: "2026-11-26", dateMode: "travel" },
    );
    expect(inScope(2)).toBe(true);
    expect(inScope(null)).toBe(false);
    expect(inScope(3)).toBe(false);
  });

  it("distinguishes estimated sale, missing cost, and a recorded zero", () => {
    const inventory = { unit_cost: null, total_qty: 3 };
    const note = (meta: Record<string, unknown>) =>
      `[OFI_INV_META]${JSON.stringify(meta)}[/OFI_INV_META]`;
    expect(
      readInventoryCost({ ...inventory, note: note({ saleTotalPrice: 200 }) })
        .total,
    ).toBeNull();
    expect(
      readInventoryCost({ ...inventory, note: note({ costTotalPrice: 0 }) }),
    ).toMatchObject({
      total: 0,
      source: "inventory_total",
    });
    expect(
      readInventoryCost({
        ...inventory,
        unit_cost: "17.35",
        note: note({ costTotalPrice: "invalid" }),
      }),
    ).toMatchObject({
      total: 52.05,
      source: "inventory_unit",
    });
  });
});
