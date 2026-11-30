import { describe, expect, it } from "vitest";
import {
  getEventDetails,
  getEventLink,
  getEventsForDay,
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
