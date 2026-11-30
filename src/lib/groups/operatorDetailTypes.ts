export type GroupOperatorAmount = { currency: string; amount: number };

export type GroupOperatorServiceDetail = {
  /** ID used in payment allocations and due references. */
  id: number;
  /** Primary key of the inventory or reservation service. */
  recordId: number;
  number: number | null;
  source: "inventory" | "booking_service";
  departureId: number | null;
  /** False when a record in scope references this service from another scope. */
  inScope: boolean;
  bookingId: number | null;
  name: string;
  type: string;
  quantity: number | null;
  unitCost: number | null;
  cost: number | null;
  currency: string | null;
  costSource: "inventory_total" | "inventory_unit" | "booking_cost" | null;
  /** Explicit service allocations from payments in the selected scope. */
  paid: GroupOperatorAmount[];
  pendingDues: GroupOperatorAmount[];
  /** Same-currency coverage across all group departures, including outside the filter. */
  paidForCost: number | null;
  /** Reported cost less paidForCost. */
  costBalance: number | null;
};

export type GroupOperatorPaymentAllocationDetail = {
  serviceRef: number;
  serviceId: number | null;
  amountPayment: number;
  paymentCurrency: string;
  amountService: number;
  serviceCurrency: string | null;
  fxRate: number | null;
};

export type GroupOperatorPaymentDetail = {
  id: number;
  number: number | null;
  departureId: number | null;
  passengerId: number | null;
  description: string;
  paidAt: string | null;
  createdAt: string;
  cash: GroupOperatorAmount[];
  serviceRefs: number[];
  allocations: GroupOperatorPaymentAllocationDetail[];
  /** Unassigned amount in the payment's allocation currency. */
  unallocated: GroupOperatorAmount;
};

export type GroupOperatorDueDetail = {
  id: number;
  number: number | null;
  departureId: number | null;
  passengerId: number | null;
  serviceRef: string | null;
  serviceId: number | null;
  concept: string;
  dueDate: string;
  status: string;
  state: "pending" | "overdue" | "paid" | "cancelled";
  amount: number;
  currency: string;
};

export type GroupOperatorDetailMoney = {
  currency: string;
  cost: number | null;
  operatorCollected?: number;
  operatorPaid: number;
  operatorDue: number;
};

export type GroupOperatorDetail = {
  id: number;
  number: number;
  name: string;
  services: GroupOperatorServiceDetail[];
  payments: GroupOperatorPaymentDetail[];
  dues: GroupOperatorDueDetail[];
  money: GroupOperatorDetailMoney[];
};

export type GroupOperatorDetailResponse = {
  agencyId: number;
  group: {
    id: number;
    number: number | null;
    publicId: string | null;
    name: string;
    status: string;
    departureDate: string | null;
    returnDate: string | null;
  };
  scope: string | null;
  departures: Array<{
    id: number;
    number: number | null;
    publicId: string | null;
    name: string;
    status: string;
    departureDate: string | null;
    returnDate: string | null;
  }>;
  operators: GroupOperatorDetail[];
};
