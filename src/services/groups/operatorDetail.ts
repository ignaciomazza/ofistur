import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  endOfDayUtcFromDateKeyInBuenosAires,
  startOfDayUtcFromDateKeyInBuenosAires,
  toDateKeyInBuenosAiresLegacySafe,
  todayDateKeyInBuenosAires,
} from "@/lib/buenosAiresDate";
import { groupOperatorCashLines } from "@/lib/groups/cashLines";
import { normalizeCurrencyCode } from "@/lib/groups/currency";
import type {
  GroupOperatorAmount,
  GroupOperatorDetail,
  GroupOperatorDetailMoney,
  GroupOperatorDueDetail,
  GroupOperatorPaymentAllocationDetail,
  GroupOperatorServiceDetail,
} from "@/lib/groups/operatorDetailTypes";
import {
  asPayloadObject,
  parseGroupOperatorPaymentAllocations,
  sumAssignedAmount,
} from "@/lib/groups/operatorPaymentsValidation";
import { readGroupReceiptServiceAllocations } from "@/lib/groups/receiptServiceAllocations";
import { getOperatorPaymentAllocatableAmount } from "@/utils/investments/allocations";
import {
  loadGroupOperatorServices,
  resolveGroupOperatorServiceReference,
  type GroupOperatorServiceSource,
} from "@/services/groups/operatorServices";

type ReadScope = {
  departureId?: number | null;
  dateMode: "creation" | "travel";
  from: string;
  to: string;
};

type ScopeGroup = {
  created_at: Date;
  start_date: Date | null;
  departures: Array<{
    id_travel_group_departure: number;
    departure_date: Date;
  }>;
};

export function groupOperatorScope(group: ScopeGroup, scope: ReadScope) {
  const { departureId, dateMode, from, to } = scope;
  const departures = new Map(
    group.departures.map((row) => [
      row.id_travel_group_departure,
      row.departure_date,
    ]),
  );
  const start =
    dateMode === "creation" && from
      ? startOfDayUtcFromDateKeyInBuenosAires(from)
      : null;
  const end =
    dateMode === "creation" && to
      ? endOfDayUtcFromDateKeyInBuenosAires(to)
      : null;
  const matchesCreation =
    (!start || group.created_at >= start) && (!end || group.created_at <= end);

  return (id: number | null) => {
    if (departureId !== undefined && id !== departureId) return false;
    if (dateMode === "creation") return matchesCreation;
    if (!from && !to) return true;
    const date = id == null ? group.start_date : departures.get(id);
    const key = toDateKeyInBuenosAiresLegacySafe(date);
    return !!key && (!from || key >= from) && (!to || key <= to);
  };
}

const paymentSelect = {
  id_travel_group_operator_payment: true,
  agency_travel_group_operator_payment_id: true,
  travel_group_id: true,
  travel_group_departure_id: true,
  travel_group_passenger_id: true,
  operator_id: true,
  description: true,
  amount: true,
  currency: true,
  paid_at: true,
  created_at: true,
  payment_method: true,
  account: true,
  service_refs: true,
  payload: true,
} satisfies Prisma.TravelGroupOperatorPaymentSelect;

const dueSelect = {
  id_travel_group_operator_due: true,
  agency_travel_group_operator_due_id: true,
  travel_group_id: true,
  travel_group_departure_id: true,
  travel_group_passenger_id: true,
  operator_id: true,
  concept: true,
  service_ref: true,
  due_date: true,
  status: true,
  amount: true,
  currency: true,
} satisfies Prisma.TravelGroupOperatorDueSelect;

type GroupOperatorRecords = {
  services: GroupOperatorServiceSource[];
  payments: Prisma.TravelGroupOperatorPaymentGetPayload<{
    select: typeof paymentSelect;
  }>[];
  dues: Prisma.TravelGroupOperatorDueGetPayload<{ select: typeof dueSelect }>[];
  receipts: Array<{
    travel_group_departure_id: number | null;
    metadata: unknown;
  }>;
};

function indexRecords<T>(records: T[], key: (row: T) => number) {
  const index = new Map<number, T[]>();
  for (const row of records) {
    const id = key(row);
    const bucket = index.get(id);
    if (bucket) bucket.push(row);
    else index.set(id, [row]);
  }
  return index;
}

export async function loadGroupOperatorActivity(args: {
  agencyId: number;
  groupIds: number[];
  operatorId: number | null;
  includeCollected: boolean;
}) {
  const { agencyId, groupIds, operatorId, includeCollected } = args;
  const where = { id_agency: agencyId, travel_group_id: { in: groupIds } };
  const [services, payments, dues, receipts, operators] = await Promise.all([
    loadGroupOperatorServices(prisma, agencyId, groupIds),
    prisma.travelGroupOperatorPayment.findMany({
      where: { ...where, operator_id: operatorId ?? { not: null } },
      select: paymentSelect,
      orderBy: [
        { paid_at: "desc" },
        { id_travel_group_operator_payment: "desc" },
      ],
    }),
    prisma.travelGroupOperatorDue.findMany({
      where: {
        ...where,
        ...(operatorId == null
          ? {}
          : { OR: [{ operator_id: operatorId }, { operator_id: null }] }),
      },
      select: dueSelect,
      orderBy: [{ due_date: "asc" }, { id_travel_group_operator_due: "asc" }],
    }),
    includeCollected
      ? prisma.travelGroupReceipt.findMany({
          where,
          select: {
            travel_group_id: true,
            travel_group_departure_id: true,
            metadata: true,
          },
        })
      : [],
    prisma.operator.findMany({
      where: {
        id_agency: agencyId,
        ...(operatorId == null ? {} : { id_operator: operatorId }),
      },
      select: { id_operator: true, agency_operator_id: true, name: true },
    }),
  ]);
  const servicesByGroup = indexRecords(services, (row) => row.groupId);
  const paymentsByGroup = indexRecords(payments, (row) => row.travel_group_id);
  const duesByGroup = indexRecords(dues, (row) => row.travel_group_id);
  const receiptsByGroup = indexRecords(receipts, (row) => row.travel_group_id);
  return {
    operatorFound: operatorId == null || operators.length > 0,
    forGroup: (groupId: number, inScope: (id: number | null) => boolean) =>
      buildGroupOperatorDetails(
        {
          services: (servicesByGroup.get(groupId) ?? []).map(
            (row) => row.service,
          ),
          payments: paymentsByGroup.get(groupId) ?? [],
          dues: duesByGroup.get(groupId) ?? [],
          receipts: receiptsByGroup.get(groupId) ?? [],
        },
        operators,
        inScope,
        includeCollected,
      ),
  };
}

const roundMoney = (amount: number) =>
  Math.round((amount + Number.EPSILON) * 100) / 100;

function addAmount(
  list: GroupOperatorAmount[],
  currency: string,
  amount: number,
) {
  const row = list.find((item) => item.currency === currency);
  if (row) row.amount = roundMoney(row.amount + amount);
  else list.push({ currency, amount: roundMoney(amount) });
}

type OperatorSource = {
  id_operator: number;
  agency_operator_id: number;
  name: string;
};
type OperatorDetailState = {
  row: GroupOperatorDetail;
  money: Map<string, GroupOperatorDetailMoney>;
  services: Map<number, GroupOperatorServiceDetail>;
};

export function buildGroupOperatorDetails(
  data: GroupOperatorRecords,
  operators: OperatorSource[],
  inScope: (id: number | null) => boolean,
  includeCollected: boolean,
  today = todayDateKeyInBuenosAires(),
): GroupOperatorDetail[] {
  const operatorById = new Map(operators.map((row) => [row.id_operator, row]));
  const services = new Map(data.services.map((row) => [row.id, row]));
  const details = new Map<number, OperatorDetailState>();
  const coverage = new Map<number, number>();
  const getOperator = (id: number | null) => {
    const operator = id == null ? undefined : operatorById.get(id);
    if (!operator) return null;
    const known = details.get(operator.id_operator);
    if (known) return known;
    const next: OperatorDetailState = {
      row: {
        id: operator.id_operator,
        number: operator.agency_operator_id,
        name: operator.name,
        services: [],
        payments: [],
        dues: [],
        money: [],
      },
      money: new Map(),
      services: new Map(),
    };
    details.set(operator.id_operator, next);
    return next;
  };
  const getMoney = (operator: OperatorDetailState, currency: string) => {
    const known = operator.money.get(currency);
    if (known) return known;
    const next: GroupOperatorDetailMoney = {
      currency,
      cost: null,
      operatorPaid: 0,
      operatorDue: 0,
      ...(includeCollected ? { operatorCollected: 0 } : {}),
    };
    operator.money.set(currency, next);
    return next;
  };
  const addService = (
    operator: OperatorDetailState,
    service: GroupOperatorServiceSource,
  ) => {
    const known = operator.services.get(service.id);
    if (known) return known;
    const { operatorId, ...record } = service;
    const belongsToScope =
      operatorId === operator.row.id && inScope(record.departureId);
    const row: GroupOperatorServiceDetail = {
      ...record,
      inScope: belongsToScope,
      paid: [],
      pendingDues: [],
      paidForCost: null,
      costBalance: null,
    };
    operator.services.set(row.id, row);
    if (belongsToScope && row.currency && row.cost != null) {
      const money = getMoney(operator, row.currency);
      money.cost = roundMoney((money.cost ?? 0) + row.cost);
    }
    return row;
  };
  for (const service of data.services) {
    if (!inScope(service.departureId)) continue;
    const operator = getOperator(service.operatorId);
    if (operator) addService(operator, service);
  }
  for (const payment of data.payments) {
    const payload = asPayloadObject(payment.payload);
    const storedAllocations = parseGroupOperatorPaymentAllocations(
      payload.allocations,
    );
    const resolved = storedAllocations.map((line) => ({
      line,
      linked: resolveGroupOperatorServiceReference(
        services,
        line.service_id,
        payment.travel_group_departure_id,
      ),
    }));
    for (const { line, linked } of resolved) {
      if (
        linked &&
        linked.operatorId === payment.operator_id &&
        linked.currency &&
        linked.currency === line.service_currency &&
        line.amount_service > 0
      ) {
        coverage.set(
          linked.id,
          roundMoney((coverage.get(linked.id) ?? 0) + line.amount_service),
        );
      }
    }
    if (!inScope(payment.travel_group_departure_id)) continue;
    const operator = getOperator(payment.operator_id);
    if (!operator) continue;
    const cash: GroupOperatorAmount[] = [];
    for (const line of groupOperatorCashLines(payment)) {
      addAmount(cash, line.currency, line.amount);
      const money = getMoney(operator, line.currency);
      money.operatorPaid = roundMoney(money.operatorPaid + line.amount);
    }
    const currency = normalizeCurrencyCode(payment.currency);
    const allocations: GroupOperatorPaymentAllocationDetail[] = resolved.map(
      ({ line, linked }) => {
        const service =
          linked &&
          (linked.operatorId == null || linked.operatorId === operator.row.id)
            ? addService(operator, linked)
            : null;
        const serviceCurrency = line.service_currency ?? null;
        // A legacy reference or a missing currency does not establish an amount paid for the service.
        if (service && serviceCurrency && line.amount_service > 0)
          addAmount(service.paid, serviceCurrency, line.amount_service);
        return {
          serviceRef: line.service_id,
          serviceId: service?.id ?? null,
          amountPayment: line.amount_payment,
          paymentCurrency: line.payment_currency ?? currency,
          amountService: line.amount_service,
          serviceCurrency,
          fxRate: line.fx_rate,
        };
      },
    );
    const allocatable = getOperatorPaymentAllocatableAmount(
      Number(payment.amount),
      Number(payload.payment_fee_amount ?? 0),
    );
    const assigned = sumAssignedAmount(
      storedAllocations.filter(
        (line) => (line.payment_currency ?? currency) === currency,
      ),
    );
    operator.row.payments.push({
      id: payment.id_travel_group_operator_payment,
      number: payment.agency_travel_group_operator_payment_id,
      departureId: payment.travel_group_departure_id,
      passengerId: payment.travel_group_passenger_id,
      description: payment.description,
      paidAt: payment.paid_at?.toISOString() ?? null,
      createdAt: payment.created_at.toISOString(),
      cash,
      serviceRefs: payment.service_refs,
      allocations,
      unallocated: {
        currency,
        amount: Math.max(0, roundMoney(allocatable - assigned)),
      },
    });
  }
  for (const due of data.dues) {
    if (!inScope(due.travel_group_departure_id)) continue;
    const linked = resolveGroupOperatorServiceReference(
      services,
      due.service_ref,
      due.travel_group_departure_id,
    );
    const operator = getOperator(due.operator_id ?? linked?.operatorId ?? null);
    if (!operator) continue;
    const service =
      linked &&
      (linked.operatorId == null || linked.operatorId === operator.row.id)
        ? addService(operator, linked)
        : null;
    const date = toDateKeyInBuenosAiresLegacySafe(due.due_date)!;
    const state = groupOperatorDueState(due.status, date, today);
    const currency = normalizeCurrencyCode(due.currency);
    const amount = Number(due.amount);
    if (state === "pending" || state === "overdue") {
      const money = getMoney(operator, currency);
      money.operatorDue = roundMoney(money.operatorDue + amount);
      if (service) addAmount(service.pendingDues, currency, amount);
    }
    operator.row.dues.push({
      id: due.id_travel_group_operator_due,
      number: due.agency_travel_group_operator_due_id,
      departureId: due.travel_group_departure_id,
      passengerId: due.travel_group_passenger_id,
      serviceRef: due.service_ref,
      serviceId: service?.id ?? null,
      concept: due.concept,
      dueDate: date,
      status: due.status,
      state,
      amount,
      currency,
    });
  }
  for (const receipt of includeCollected ? data.receipts : []) {
    if (!inScope(receipt.travel_group_departure_id)) continue;
    for (const line of readGroupReceiptServiceAllocations(receipt.metadata)) {
      const operator = getOperator(line.operator_id);
      if (!operator) continue;
      const money = getMoney(
        operator,
        normalizeCurrencyCode(line.service_currency),
      );
      money.operatorCollected = roundMoney(
        (money.operatorCollected ?? 0) + line.amount_service,
      );
    }
  }
  return Array.from(details.values(), ({ row, services, money }) => {
    for (const service of services.values()) {
      if (service.inScope && service.cost != null && service.currency) {
        service.paidForCost = coverage.get(service.id) ?? 0;
        service.costBalance = Math.max(
          0,
          roundMoney(service.cost - service.paidForCost),
        );
      }
    }
    row.services = [...services.values()].sort((a, b) => a.id - b.id);
    row.money = [...money.values()].sort((a, b) =>
      a.currency.localeCompare(b.currency),
    );
    return row;
  }).sort((a, b) => a.name.localeCompare(b.name, "es") || a.id - b.id);
}

export function groupOperatorDueStatus(status: string) {
  switch (status.trim().toUpperCase()) {
    case "PAGO":
    case "PAGADA":
    case "PAGADO":
      return "paid";
    case "CANCELADO":
    case "CANCELADA":
      return "cancelled";
    default:
      return "pending";
  }
}

function groupOperatorDueState(
  status: string,
  dueDate: string,
  today: string,
): GroupOperatorDueDetail["state"] {
  const registered = groupOperatorDueStatus(status);
  return registered === "pending" && dueDate < today ? "overdue" : registered;
}
