import { useEffect, useRef } from "react";
import Link from "next/link";
import { formatDateInBuenosAires } from "@/lib/buenosAiresDate";
import {
  getEventDetails,
  getEventKind,
  getEventLink,
  type CalendarEvent,
} from "./dayEvents";

const eventKinds = {
  booking: { label: "Reserva", color: "bg-sky-500" },
  service: { label: "Servicio", color: "bg-emerald-500" },
  client_payment: { label: "Cuota de cliente", color: "bg-violet-500" },
  operator_due: { label: "Vencimiento de operador", color: "bg-rose-500" },
  birthday: { label: "Cumpleaños", color: "bg-pink-500" },
  note: { label: "Nota", color: "bg-amber-500" },
};

const actionClass =
  "inline-flex min-h-9 items-center gap-1 rounded-md text-sm font-semibold text-sky-800 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 dark:text-sky-200";

const daySteps = [
  { offset: -1, label: "Día anterior", path: "m15 6-6 6 6 6" },
  { offset: 1, label: "Día siguiente", path: "m9 6 6 6-6 6" },
] as const;

type Props = {
  day: {
    date: string;
    presentation: "inline" | "interactive";
    focusRequest: object | null;
  };
  events: CalendarEvent[];
  selectedEventId?: string;
  loading: boolean;
  failed: boolean;
  canOpenPaymentPlans: boolean;
  canOpenOperatorPayments: boolean;
  onClose: () => void;
  onMoveDay: (offset: -1 | 1) => void;
  onOpenNote: (event: CalendarEvent) => void;
  onCreateNote?: () => void;
};

export default function DayDetailPanel({
  day,
  events,
  selectedEventId,
  loading,
  failed,
  canOpenPaymentPlans,
  canOpenOperatorPayments,
  onClose,
  onMoveDay,
  onOpenNote,
  onCreateNote,
}: Props) {
  const { date, presentation, focusRequest } = day;
  const inline = presentation === "inline";
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const selectedHeadingRef = useRef<HTMLHeadingElement>(null);
  const selectedIndex = events.findIndex(
    (event) => event.id === selectedEventId,
  );
  const orderedEvents =
    selectedIndex > 0
      ? [
          events[selectedIndex],
          ...events.slice(0, selectedIndex),
          ...events.slice(selectedIndex + 1),
        ]
      : events;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const desktop = window.matchMedia("(min-width: 1280px)");

    const updatePresentation = () => {
      const modal = !inline && !desktop.matches;
      if (dialog.open && dialog.matches(":modal") === modal) return;
      const active = document.activeElement;
      const focusedControl =
        active instanceof HTMLElement && dialog.contains(active) ? active : null;
      if (dialog.open) dialog.close();
      if (modal) {
        dialog.showModal();
      } else {
        dialog.open = true;
      }
      focusedControl?.focus({ preventScroll: true });
    };

    updatePresentation();
    desktop.addEventListener("change", updatePresentation);
    return () => {
      desktop.removeEventListener("change", updatePresentation);
      if (dialog.matches(":modal")) dialog.close();
    };
  }, [inline]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog) dialog.scrollTop = 0;
  }, [date, focusRequest]);

  useEffect(() => {
    if (!focusRequest) return;
    if (selectedHeadingRef.current) {
      selectedHeadingRef.current.focus();
    } else {
      closeRef.current?.focus();
    }
  }, [focusRequest]);

  return (
    <dialog
      ref={dialogRef}
      id="calendar-day-detail"
      open={inline || undefined}
      aria-labelledby="calendar-day-heading"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          !event.currentTarget.open ||
          event.currentTarget.matches(":modal")
        )
          return;
        event.preventDefault();
        onClose();
      }}
      className={`${inline ? "relative m-0 mt-4 max-h-[min(32rem,70dvh)] w-full rounded-3xl border shadow-sm" : "fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-[min(100%,25rem)] border-l shadow-xl backdrop:bg-slate-950/35"} max-w-none overflow-y-auto overscroll-contain border-sky-200 bg-sky-50 p-0 text-sky-950 dark:border-white/10 dark:bg-slate-900 dark:text-sky-50 xl:absolute xl:inset-0 xl:mt-0 xl:size-full xl:max-h-none xl:rounded-3xl xl:border xl:shadow-sm`}
    >
      <header className="sticky top-0 z-10 border-b border-sky-200/80 bg-sky-50 px-5 pb-4 pt-2 dark:border-white/10 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2">
            <p className="py-1 text-xs font-semibold uppercase tracking-wide text-sky-800 dark:text-sky-200">
              Detalle del día
            </p>
            <div className="flex items-center">
              {daySteps.map(({ offset, label, path }) => (
                <button
                  key={offset}
                  type="button"
                  aria-label={label}
                  onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true });
                    onMoveDay(offset);
                  }}
                  className="grid size-10 place-items-center rounded-full text-sky-800 hover:bg-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 dark:text-sky-200 dark:hover:bg-white/10"
                >
                  <svg
                    aria-hidden="true"
                    className="size-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d={path} />
                  </svg>
                </button>
              ))}
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            aria-label="Cerrar detalle del día"
            onClick={onClose}
            className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-sky-900 hover:bg-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 dark:text-sky-100 dark:hover:bg-white/10"
          >
            <svg
              aria-hidden="true"
              className="size-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <h2
          id="calendar-day-heading"
          aria-live="polite"
          aria-atomic="true"
          className="text-lg font-semibold leading-snug first-letter:uppercase"
        >
          <time dateTime={date}>
            {formatDateInBuenosAires(date, { dateStyle: "full" })}
          </time>
        </h2>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <p
            role="status"
            className="text-sm text-sky-950/75 dark:text-sky-100/80"
          >
            {loading
              ? "Cargando eventos…"
              : failed
                ? "No se pudieron cargar los eventos."
                : `${events.length} ${events.length === 1 ? "evento" : "eventos"}`}
          </p>
          {onCreateNote && (
            <button
              type="button"
              className={actionClass}
              onClick={onCreateNote}
            >
              + Nueva nota
            </button>
          )}
        </div>
      </header>

      {!loading &&
        !failed &&
        (events.length === 0 ? (
          <p className="px-5 py-6 text-sm text-sky-950/75 dark:text-sky-100/80">
            No hay eventos para esta fecha con los filtros actuales.
          </p>
        ) : (
          <ul className="divide-y divide-sky-200/80 dark:divide-white/10">
            {orderedEvents.map((event) => {
              const kind = getEventKind(event);
              const isSelected = event.id === selectedEventId;
              const { label, color } = eventKinds[kind];
              const details = getEventDetails(event);
              const link = getEventLink(event);
              const showLink =
                link &&
                (link.href !== "/finance/payment-plans" ||
                  canOpenPaymentPlans) &&
                (link.href !== "/operators/payments" ||
                  canOpenOperatorPayments);

              return (
                <li
                  key={event.id}
                  data-selected={isSelected || undefined}
                  className={`px-5 py-4 [overflow-wrap:anywhere] ${isSelected ? "bg-sky-100/70 dark:bg-sky-400/10" : ""}`}
                >
                  <p className="flex items-center gap-2 text-xs font-medium text-sky-950/75 dark:text-sky-100/80">
                    <span
                      aria-hidden="true"
                      className={`size-2 shrink-0 rounded-full ${color}`}
                    />
                    {event.extendedProps?.origin === "groups" && "Grupal · "}
                    {label}
                  </p>
                  <h3
                    ref={isSelected ? selectedHeadingRef : undefined}
                    tabIndex={isSelected ? -1 : undefined}
                    className="mt-1 text-sm font-semibold"
                  >
                    {event.title}
                  </h3>
                  {details.length > 0 && (
                    <dl className="mt-2 space-y-1 text-xs leading-relaxed">
                      {details.map(([name, value]) => (
                        <div
                          key={name}
                          className="grid grid-cols-[minmax(4.5rem,1fr)_2fr] gap-x-2"
                        >
                          <dt className="text-sky-950/70 dark:text-sky-100/75">
                            {name}
                          </dt>
                          <dd className="whitespace-pre-wrap">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {kind === "note" && event.extendedProps?.content && (
                    <p className="mt-2 whitespace-pre-wrap text-sm">
                      {event.extendedProps.content}
                    </p>
                  )}
                  {kind === "note" ? (
                    <button
                      type="button"
                      className={`mt-1 ${actionClass}`}
                      onClick={() => onOpenNote(event)}
                      aria-label={`Abrir nota ${event.title}`}
                    >
                      Abrir nota <span aria-hidden="true">→</span>
                    </button>
                  ) : (
                    showLink && (
                      <Link
                        href={link.href}
                        prefetch={false}
                        className={`mt-1 ${actionClass}`}
                        aria-label={`${link.label} de ${event.title}`}
                      >
                        {link.label} <span aria-hidden="true">→</span>
                      </Link>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        ))}
    </dialog>
  );
}
