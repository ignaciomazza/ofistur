import { describe, expect, it } from "vitest";
import {
  getDepartureGridEvents,
  getEventDetails,
  getEventLink,
  getEventsForDay,
  getTripActivityByDay,
  normalizeCalendarEvent,
  type CalendarEvent,
} from "@/app/calendar/dayEvents";
import { calendarTravelOverlaps } from "@/lib/calendarTravelDates";

describe("eventos del día del calendario", () => {
  const booking = normalizeCalendarEvent({
    id: "b-12",
    title: "Reserva de varios días",
    start: "2026-11-25T00:00:00.000Z",
    extendedProps: { returnDate: "2026-11-28T02:00:00.000Z" },
  })!;
  const group = normalizeCalendarEvent({
    id: "group-departure-4",
    title: "Salida grupal",
    start: "2026-11-26",
    extendedProps: {
      origin: "groups",
      kind: "booking",
      returnDate: "2026-11-28",
      groupId: 8,
    },
  })!;
  const note = normalizeCalendarEvent({
    id: "n-5",
    title: "Nota del día",
    start: "2026-11-26T00:00:00.000Z",
  })!;

  it("incluye salida, días intermedios y regreso usando el mismo fin exclusivo que la grilla", () => {
    const events = [group, note, booking];
    expect(booking).toMatchObject({
      start: "2026-11-25",
      end: "2026-11-28",
      allDay: true,
    });
    expect(getEventsForDay(events, "2026-11-25")).toEqual([booking]);
    expect(getEventsForDay(events, "2026-11-26")).toEqual([
      booking,
      note,
      group,
    ]);
    expect(getEventsForDay(events, "2026-11-27")).toEqual([booking, group]);
    expect(getEventsForDay(events, "2026-11-28")).toEqual([group]);
    expect(getEventsForDay(events, "2026-11-29")).toEqual([]);
    expect(getEventDetails(booking)).toContainEqual(["Regreso", "27/11/2026"]);
  });

  it("mantiene el fin exclusivo explícito y trata fechas de regreso anteriores como eventos de un día", () => {
    const event = normalizeCalendarEvent({ ...booking, end: "2026-11-26" })!;
    const service = normalizeCalendarEvent({
      id: "s-23",
      title: "Servicio",
      start: "2026-11-26",
      extendedProps: { returnDate: "2026-11-25" },
    })!;
    expect(event.end).toBe("2026-11-26");
    expect(getEventsForDay([event, service], "2026-11-26")).toEqual([service]);
    expect(getEventsForDay([service], "2026-11-27")).toEqual([]);
    expect(normalizeCalendarEvent({ ...service, start: null })).toBeNull();
  });

  it("muestra reservas, servicios y grupales solo en su salida en Mes y Semana y conserva su duración en el detalle", () => {
    const service = normalizeCalendarEvent({
      id: "s-9",
      title: "Servicio entre meses",
      start: "2026-11-30T00:00:00.000Z",
      extendedProps: { returnDate: "2026-12-03T03:00:00.000Z" },
    })!;
    const events = [booking, group, service, note];
    const departures = getDepartureGridEvents(events);

    for (const [index, event] of [booking, group, service].entries()) {
      expect(departures[index]).toEqual({ ...event, end: undefined });
      expect(getEventsForDay(departures, event.start)).toContain(
        departures[index],
      );
    }
    expect(departures[3]).toBe(note);
    expect(getEventsForDay(departures, "2026-12-03")).toEqual([]);
    expect(getEventsForDay(events, "2026-12-03")).toEqual([service]);
  });

  it("cuenta cada salida y cada viaje en curso durante los días visibles, incluido el regreso", () => {
    const services = ["s-7", "s-8"].map(
      (id) =>
        normalizeCalendarEvent({
          id,
          title: "Mismo titular",
          start: "2026-11-28",
          extendedProps: { bookingId: 12, returnDate: "2026-11-29" },
        })!,
    );
    const dayTrip = normalizeCalendarEvent({
      id: "b-10",
      title: "Salida y regreso en el día",
      start: "2026-11-29",
      extendedProps: { returnDate: "2026-11-29" },
    })!;

    expect(
      getTripActivityByDay(
        [booking, group, note, dayTrip, ...services],
        "2026-11-25",
        "2026-12-01",
      ),
    ).toEqual(
      new Map([
        ["2026-11-25", { departures: 1, ongoing: 0 }],
        ["2026-11-26", { departures: 1, ongoing: 1 }],
        ["2026-11-27", { departures: 0, ongoing: 2 }],
        ["2026-11-28", { departures: 2, ongoing: 1 }],
        ["2026-11-29", { departures: 1, ongoing: 2 }],
      ]),
    );
  });

  it("limita el recuento al mes incluso con viajes muy largos y fines exclusivos en sus límites", () => {
    const events: CalendarEvent[] = [
      { ...booking, start: "2000-01-01", end: "9999-01-01" },
      { ...group, end: "2026-12-01" },
      { ...booking, start: "2027-01-01", end: "2027-01-02" },
    ];
    const activity = getTripActivityByDay(events, "2026-12-01", "2027-01-01");

    expect(activity.size).toBe(31);
    expect(activity.get("2026-12-01")).toEqual({ departures: 0, ongoing: 1 });
    expect(activity.get("2026-12-31")).toEqual({ departures: 0, ongoing: 1 });
    expect(activity.has("2026-11-30")).toBe(false);
    expect(activity.has("2027-01-01")).toBe(false);
  });

  it("reutiliza los destinos de grilla y no inventa IDs de reserva para vencimientos o servicios", () => {
    expect(getEventLink(booking)?.href).toBe("/bookings/services/12");
    expect(
      getEventLink({
        id: "s-23",
        extendedProps: { bookingPublicId: "res-publica" },
      })?.href,
    ).toBe("/bookings/services/res-publica");
    expect(getEventLink(group)?.href).toBe("/groups/8");
    expect(getEventLink(note)).toBeNull();
    expect(getEventLink({ id: "s-23" })).toBeNull();
    expect(getEventLink({ id: "cp-23" })?.href).toBe("/finance/payment-plans");
    expect(getEventLink({ id: "od-23" })?.href).toBe("/operators/payments");
    expect(getEventLink({ id: "bd-23-2026" })?.href).toBe("/clients/panel");
  });

  it("presenta importes y estados de cuotas grupales", () => {
    const payment: CalendarEvent = {
      id: "group-plan-7",
      title: "Cuota grupal",
      start: "2026-11-26",
      extendedProps: {
        origin: "groups",
        kind: "client_payment",
        groupId: 8,
        status: "PENDIENTE",
        amount: 1250,
        currency: "ARS",
      },
    };
    expect(getEventLink(payment)?.href).toBe("/groups/8");
    expect(getEventDetails(payment)).toEqual([
      ["Estado", "PENDIENTE"],
      ["Importe", expect.stringContaining("1.250,00")],
    ]);
  });
});

describe("solapamiento con el rango de días de viaje", () => {
  const range = { from: "2026-11-26", to: "2026-11-29" };

  it("incluye un viaje anterior al rango hasta el regreso inclusive en ambos formatos de fecha", () => {
    expect(
      calendarTravelOverlaps(
        new Date("2026-11-23T00:00:00Z"),
        new Date("2026-11-26T00:00:00Z"),
        range,
      ),
    ).toBe(true);
    expect(calendarTravelOverlaps("2026-11-25", "2026-11-27", range)).toBe(
      true,
    );
    expect(
      calendarTravelOverlaps("2026-11-25", "2026-11-26T02:00:00Z", range),
    ).toBe(false);
    expect(calendarTravelOverlaps("2026-11-22", "2026-11-25", range)).toBe(
      false,
    );
    expect(calendarTravelOverlaps("2026-11-29", null, range)).toBe(true);
    expect(calendarTravelOverlaps("2026-11-30", "2026-12-01", range)).toBe(
      false,
    );
  });

  it("admite extremos independientes y un día sin regreso", () => {
    expect(
      calendarTravelOverlaps("2026-11-20", null, { from: null, to: range.to }),
    ).toBe(true);
    expect(
      calendarTravelOverlaps("2026-11-20", null, {
        from: range.from,
        to: null,
      }),
    ).toBe(false);
    expect(
      calendarTravelOverlaps("2026-11-25", "2026-12-01", {
        from: range.to,
        to: range.from,
      }),
    ).toBe(false);
  });
});
