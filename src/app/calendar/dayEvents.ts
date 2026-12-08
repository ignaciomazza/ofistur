import {
  addDaysToDateKey,
  formatDateOnlyInBuenosAires,
  toDateKeyInBuenosAiresLegacySafe,
} from "@/lib/buenosAiresDate";

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end?: string;
  allDay?: boolean;
  extendedProps?: {
    groupId?: number;
    origin?: "groups" | "standard";
    kind?:
      | "booking"
      | "service"
      | "note"
      | "birthday"
      | "client_payment"
      | "operator_due";
    content?: string;
    creator?: string;
    bookingPublicId?: number | string;
    bookingId?: number;
    details?: string;
    paxCount?: number;
    clientStatus?: string;
    status?: string;
    servicesCount?: number;
    returnDate?: string | Date | null;
    serviceType?: string;
    destination?: string;
    reference?: string;
    description?: string;
    note?: string;
    amount?: number;
    currency?: string;
    paymentId?: number;
    paymentPublicId?: number;
    operatorDueId?: number;
    operatorDuePublicId?: number;
    clientId?: number;
    birthDate?: string | Date;
    turningAge?: number;
  };
}

type EventKind = NonNullable<
  NonNullable<CalendarEvent["extendedProps"]>["kind"]
>;

export function getEventKind(event: {
  id: string;
  extendedProps?: CalendarEvent["extendedProps"];
}): EventKind {
  if (event.extendedProps?.kind) return event.extendedProps.kind;
  if (event.id.startsWith("n-")) return "note";
  if (event.id.startsWith("s-")) return "service";
  if (event.id.startsWith("cp-")) return "client_payment";
  if (event.id.startsWith("od-")) return "operator_due";
  if (event.id.startsWith("bd-")) return "birthday";
  return "booking";
}

export function normalizeCalendarEvent(
  event: Omit<CalendarEvent, "start" | "end"> & {
    start: string | null;
    end?: string | null;
  },
): CalendarEvent | null {
  const start = toDateKeyInBuenosAiresLegacySafe(event.start);
  if (!start) return null;

  const kind = getEventKind(event);
  const returnDate =
    kind === "booking" || kind === "service"
      ? toDateKeyInBuenosAiresLegacySafe(event.extendedProps?.returnDate)
      : null;
  const end =
    toDateKeyInBuenosAiresLegacySafe(event.end) ??
    (returnDate && returnDate > start ? addDaysToDateKey(returnDate, 1) : null);

  return {
    ...event,
    start,
    end: end && end > start ? end : undefined,
    allDay: true,
    extendedProps: { ...event.extendedProps, kind },
  };
}

export function getDepartureGridEvents(events: CalendarEvent[]): CalendarEvent[] {
  return events.map((event) => {
    if (!event.end) return event;
    const kind = getEventKind(event);
    return kind === "booking" || kind === "service"
      ? { ...event, end: undefined }
      : event;
  });
}

export function getTripActivityByDay(
  events: CalendarEvent[],
  start: string,
  end: string,
) {
  const departures = new Map<string, number>();
  const ongoingChanges = new Map<string, number>();
  const addOngoingChange = (date: string, change: number) => {
    ongoingChanges.set(date, (ongoingChanges.get(date) ?? 0) + change);
  };

  for (const event of events) {
    if (event.start >= end || (event.end ?? event.start) < start) continue;
    const kind = getEventKind(event);
    if (kind !== "booking" && kind !== "service") continue;

    if (event.start >= start) {
      departures.set(event.start, (departures.get(event.start) ?? 0) + 1);
    }

    if (!event.end || event.end <= start) continue;
    const firstOngoing =
      event.start < start ? start : addDaysToDateKey(event.start, 1);
    if (!firstOngoing || firstOngoing >= event.end || firstOngoing >= end)
      continue;

    // Sweep just the visible dates, even for events that span many months.
    addOngoingChange(firstOngoing, 1);
    if (event.end < end) addOngoingChange(event.end, -1);
  }

  const activity = new Map<string, { departures: number; ongoing: number }>();
  let ongoing = 0;
  for (
    let date: string | null = start;
    date && date < end;
    date = addDaysToDateKey(date, 1)
  ) {
    ongoing += ongoingChanges.get(date) ?? 0;
    const departureCount = departures.get(date) ?? 0;
    if (departureCount || ongoing) {
      activity.set(date, { departures: departureCount, ongoing });
    }
  }
  return activity;
}

export function getEventsForDay(events: CalendarEvent[], date: string) {
  return events
    .filter(
      (event) =>
        event.start <= date &&
        (event.end ? date < event.end : event.start === date),
    )
    .sort(
      (a, b) =>
        a.start.localeCompare(b.start) ||
        a.title.localeCompare(b.title, "es-AR"),
    );
}

export function getEventLink(event: {
  id: string;
  extendedProps?: CalendarEvent["extendedProps"];
}) {
  const props = event.extendedProps;
  if (props?.origin === "groups") {
    return props.groupId
      ? { href: `/groups/${props.groupId}`, label: "Abrir grupal" }
      : null;
  }

  const kind = getEventKind(event);
  if (kind === "note") return null;
  if (kind === "birthday")
    return { href: "/clients/panel", label: "Abrir panel de clientes" };
  if (kind === "client_payment")
    return { href: "/finance/payment-plans", label: "Abrir planes de pago" };

  const bookingId =
    props?.bookingPublicId ??
    props?.bookingId ??
    (kind === "booking" && event.id.startsWith("b-")
      ? event.id.slice(2)
      : undefined);
  if (bookingId) {
    return {
      href: `/bookings/services/${encodeURIComponent(bookingId)}`,
      label: "Abrir reserva",
    };
  }
  return kind === "operator_due"
    ? { href: "/operators/payments", label: "Abrir pagos a operadores" }
    : null;
}

export function formatEventAmount(props: CalendarEvent["extendedProps"]) {
  if (props?.amount == null || !props.currency) return null;
  const currency = props.currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return `${props.amount} ${props.currency}`;
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(props.amount);
}

export function getEventDetails(
  event: CalendarEvent,
): Array<[string, string | number]> {
  const props = event.extendedProps;
  const kind = getEventKind(event);
  if (!props) return [];

  const details: Array<[string, string | number | null | undefined]> = [
    ["Detalle", props.details !== event.title ? props.details : undefined],
    ["Servicio", props.serviceType],
    ["Destino", props.destination],
    ["Descripción", props.description],
    ["Referencia", props.reference],
    ["Pasajeros", props.paxCount],
    ["Servicios", props.servicesCount],
    ["Estado del pasajero", props.clientStatus],
    ["Estado", props.status],
    ["Cuota", props.paymentPublicId],
    ["Vencimiento", props.operatorDuePublicId],
    ["Importe", formatEventAmount(props)],
    [
      "Nacimiento",
      props.birthDate && formatDateOnlyInBuenosAires(props.birthDate),
    ],
    ["Edad que cumple", props.turningAge],
    ["Creada por", props.creator],
    ["Observaciones", props.note],
  ];

  if (kind === "booking" || kind === "service") {
    const returnDate = toDateKeyInBuenosAiresLegacySafe(props.returnDate);
    details.unshift(
      ["Salida", formatDateOnlyInBuenosAires(event.start)],
      ["Regreso", returnDate && formatDateOnlyInBuenosAires(returnDate)],
    );
  }

  return details.filter(
    (item): item is [string, string | number] =>
      item[1] != null && item[1] !== "",
  );
}
